"""Isolate the test suite from the user's real database. Must run before ``app`` is imported."""

import atexit
import os
import shutil
import tempfile

_DATA_DIR = tempfile.mkdtemp(prefix="carteiralab-tests-")
os.environ["CARTEIRALAB_DATA_DIR"] = _DATA_DIR
os.environ["CARTEIRALAB_ALLOWED_HOSTS"] = "testserver"
atexit.register(shutil.rmtree, _DATA_DIR, ignore_errors=True)
