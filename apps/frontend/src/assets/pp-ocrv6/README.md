# PP-OCRv6 small

Text recognition models by PaddlePaddle (PaddleOCR), licensed under Apache-2.0: https://github.com/PaddlePaddle/PaddleOCR

- `detect.onnx` (finds lines of text) and `read.onnx` (reads a line) are the ONNX versions shipped in the `rapidocr` 3.10.1 package on PyPI, unchanged.
- `characters.txt` is the character list stored inside `read.onnx`.

If you replace a model, update its size in `src/utils/ppOcr.worker.js`.
