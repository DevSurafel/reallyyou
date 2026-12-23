class ReallyYouError(Exception):
    """Every verification failure raises this. Callers must treat any exception as "not confirmed"."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
