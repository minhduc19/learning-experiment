import os
import sqlite3
import tempfile
from datetime import datetime, timezone
from pathlib import Path

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from fastapi.responses import FileResponse
from starlette.background import BackgroundTask
from app.booking.database import DATABASES_DIR, NAME_PATTERN, database_lock, named_path, selected_database, validate_database

router = APIRouter(prefix='/database', tags=['booking database'])
MAX_UPLOAD = 256 * 1024 * 1024

def snapshot(source, destination):
    with sqlite3.connect(str(source)) as src, sqlite3.connect(str(destination)) as dst:
        src.backup(dst)

@router.get('/options')
def database_options():
    names = sorted(p.stem for p in DATABASES_DIR.glob('*.db')
                   if not p.is_symlink() and p.is_file() and NAME_PATTERN.fullmatch(p.stem)
                   and p.stem.casefold() != 'default')
    return ['default', *names]

@router.get('/download')
async def download_database_file(path: Path = Depends(selected_database)):
    async with database_lock(path):
        fd, name = tempfile.mkstemp(prefix='.booking-', suffix='.tmp', dir=path.parent)
        os.close(fd)
        try:
            snapshot(path, name)
        except Exception:
            Path(name).unlink(missing_ok=True)
            raise
    return FileResponse(name, filename=path.name, media_type='application/x-sqlite3', background=BackgroundTask(Path(name).unlink, missing_ok=True))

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
