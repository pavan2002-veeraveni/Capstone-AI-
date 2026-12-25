"""Thread-safe tool execution timeout guard."""

from __future__ import annotations

import concurrent.futures
from collections.abc import Callable
from typing import TypeVar

T = TypeVar("T")


class ToolTimeoutError(TimeoutError):
    """Raised when a tool invocation exceeds its configured timeout limit."""


def call_with_timeout(fn: Callable[..., T], timeout_seconds: float, *args, **kwargs) -> T:
    """Execute fn in a worker thread with a hard wall-clock timeout."""
    executor = concurrent.futures.ThreadPoolExecutor(max_workers=1)
    future = executor.submit(fn, *args, **kwargs)
    try:
        return future.result(timeout=timeout_seconds)
    except concurrent.futures.TimeoutError as exc:
        future.cancel()
        raise ToolTimeoutError(f"Tool execution exceeded timeout of {timeout_seconds:.2f}s") from exc
    finally:
        executor.shutdown(wait=False, cancel_futures=True)
