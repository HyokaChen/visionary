namespace Visionary.Server.Persistence;

public sealed class DocumentEntity
{
    public string Id { get; set; } = string.Empty;

    public string Title { get; set; } = string.Empty;

    public string Kind { get; set; } = string.Empty;

    public byte[] Snapshot { get; set; } = [];

    public byte[]? Pending { get; set; }

    public string UpdatedAt { get; set; } = string.Empty;
}

public sealed class DocumentUpdateEntity
{
    public long Id { get; set; }

    public string DocumentId { get; set; } = string.Empty;

    public byte[] Payload { get; set; } = [];

    public string ReceivedAt { get; set; } = string.Empty;
}
