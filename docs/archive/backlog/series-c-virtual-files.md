# The C series (virtual files)

Decided in [ADR-004](../../ADR-004-files-as-blob-urls.md): files are registered on the element and reach
the guest as `blob:` URLs created in its own realm. The Service-Worker hub is gone (Rejected, below).
