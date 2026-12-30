# docTR

Text recognition models by Mindee (docTR), licensed under Apache-2.0: https://github.com/mindee/doctr

The ONNX versions come from OnnxTR, also Apache-2.0: https://github.com/felixdittrich92/OnnxTR/releases

- `detect.onnx` (finds words) is `db_mobilenet_v3_large-4987e7bd.onnx`, unchanged.
- `read.onnx` (reads a word) is `parseq_dynamic_8_bit-52b16de2.onnx`, the compact version, unchanged.

If you replace a model, update its size in `src/utils/doctr.worker.js`.
