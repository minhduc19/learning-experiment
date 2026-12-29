import os
import re
import sqlite3
import tempfile
from datetime import datetime, timezone
from pathlib import Path

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from fastapi.responses import FileResponse
from starlette.background import BackgroundTask
from app.booking.database import DATABASES_DIR, DB_PATH, NAME_PATTERN, database_lock, named_path, selected_database, validate_database

router = APIRouter(prefix='/database', tags=['booking database'])
MAX_UPLOAD = 256 * 1024 * 1024
BACKUP_SUFFIX = re.compile(r'\.backup-(\d{8}T\d{12}Z)')

def snapshot(source, destination):
    with sqlite3.connect(str(source)) as src, sqlite3.connect(str(destination)) as dst:
        src.backup(dst)

@router.get('/options')
def database_options():
    names = sorted(p.stem for p in DATABASES_DIR.glob('*.db')
                   if not p.is_symlink() and p.is_file() and NAME_PATTERN.fullmatch(p.stem)
                   and p.stem.casefold() != 'default')
    return ['default', *names]

def downloadable_files():
    """Map public file IDs to live databases, each followed by its backups, newest first."""
    files = {}
    for database in database_options():
        path = selected_database(database)
        backups = []
        for candidate in path.parent.iterdir():
            match = BACKUP_SUFFIX.fullmatch(candidate.name.removeprefix(path.name))
            if match and candidate.name.startswith(path.name) and candidate.is_file() and not candidate.is_symlink():
                backups.append((datetime.strptime(match[1], '%Y%m%dT%H%M%S%fZ').replace(tzinfo=timezone.utc), candidate))
        for created, file in [(None, path), *sorted(backups, reverse=True)]:
            files[file.relative_to(DB_PATH.parent).as_posix()] = (database, created, file)
    return files

@router.get('/files')
def database_files():
    return [{'file': key, 'database': database, 'backup_created_at': created, 'size': path.stat().st_size}
            for key, (database, created, path) in downloadable_files().items()]

@router.get('/download')
async def download_database_file(file: str | None = None, path: Path = Depends(selected_database)):
    lock_path = path
    if file is not None:
        # Only listed files are served, so a crafted name cannot reach anything else.
        selected = downloadable_files().get(file)
        if selected is None:
            raise HTTPException(404, 'Database file is unavailable')
        database, _, path = selected
        lock_path = selected_database(database)
    async with database_lock(lock_path):
        fd, name = tempfile.mkstemp(prefix='.booking-', suffix='.tmp', dir=path.parent)
        os.close(fd)
        try:
            snapshot(path, name)
        except Exception:
            Path(name).unlink(missing_ok=True)
            raise
    # Backups gain a .db ending so the import form accepts them again.
    filename = path.name if path.suffix in ('.db', '.sqlite', '.sqlite3') else path.name + '.db'
    return FileResponse(name, filename=filename, media_type='application/x-sqlite3', background=BackgroundTask(Path(name).unlink, missing_ok=True))

@router.post('/upload')
async def upload_database_file(file: UploadFile = File(...), save_as: str | None = None,
                               path: Path = Depends(selected_database)):
    fd, name = tempfile.mkstemp(prefix='.booking-', suffix='.tmp', dir=path.parent)
    candidate = Path(name)
    backup_name = None
    try:
        if not file.filename or not file.filename.lower().endswith(('.db', '.sqlite', '.sqlite3')):
            raise HTTPException(400, 'Select a .db, .sqlite or .sqlite3 file')
        size = 0
        with os.fdopen(fd, 'wb') as out:
            fd = None
            while chunk := await file.read(1024 * 1024):
                size += len(chunk)
                if size > MAX_UPLOAD:
                    raise HTTPException(413, 'Database upload exceeds 256 MiB')
                out.write(chunk)
            out.flush()
            os.fsync(out.fileno())
        if not size:
            raise HTTPException(400, 'Uploaded file is empty')
        try:
            validate_database(candidate)
        except (sqlite3.Error, ValueError) as exc:
            raise HTTPException(400, f'Invalid booking database: {exc}') from exc
        if save_as is not None:
            destination = named_path(save_as)
            DATABASES_DIR.mkdir(exist_ok=True)
            try:
                os.link(candidate, destination)
            except FileExistsError as exc:
                raise HTTPException(409, 'A database with this name already exists') from exc
            return {'database': save_as}
        async with database_lock(path):
            backup = path.with_name(path.name + '.backup-' + datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S%fZ'))
            snapshot(path, backup)
            backup_name = backup.name
            # Close/checkpoint WAL before swapping so old sidecars cannot affect the replacement.
            with sqlite3.connect(str(path)) as db:
                db.execute('PRAGMA wal_checkpoint(TRUNCATE)')
                db.execute('PRAGMA journal_mode=DELETE')
            os.replace(candidate, path)
        return {'message': f'Database replaced successfully with {path.name}', 'backup': backup_name}
    finally:
        if fd is not None:
            os.close(fd)
        candidate.unlink(missing_ok=True)
        await file.close()
