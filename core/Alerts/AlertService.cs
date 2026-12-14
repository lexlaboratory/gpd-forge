namespace GpdForge.Alerts;

/// <summary><see cref="Unread"/> counts unread history entries after coalescing. The live badge uses Active.
/// <see cref="UnreadOccurrences"/> counts how many times they actually fired, so collapsing the noise
/// never hides how insistent a condition was.</summary>
public sealed record AlertSummary(int Unread, int UnreadInfo, int UnreadAviso, int UnreadCritica, AlertEvent? Latest, int UnreadOccurrences = 0)
{
    public ActiveAlert[] Active { get; init; } = [];
    public bool Monitoring { get; init; }
}

public sealed record ActiveAlert(string Key, AlertSeverity Severity, DateTimeOffset SinceUtc,
    DateTimeOffset LastSeenUtc, int Count, Guid EpisodeId);

public sealed class AlertService
{
    private readonly AlertStore store;
    internal GuardianEpisodes Episodes { get; }
    public AlertService(AlertStore store)
    {
        this.store = store;
        Episodes = new GuardianEpisodes(store.Clock);
    }
    public IReadOnlyList<AlertEvent> List(bool unreadOnly = false, int? limit = null) => store.List(unreadOnly, limit);
    public AlertEvent Publish(AlertCategory category, AlertSeverity severity, string title, string message, string? technicalData = null, string? dedupeKey = null, Guid? episodeId = null)
        => store.Publish(category, severity, title, message, technicalData, dedupeKey, episodeId);
    public bool Acknowledge(Guid id) => store.Acknowledge(id);
    public int AcknowledgeAll() => store.AcknowledgeAll();
    public bool Delete(Guid id) => store.Delete(id);
    public AlertSummary Summary()
    {
        var all = store.List();
        var unread = all.Where(x => !x.Acknowledged).ToArray();
        var (monitoring, active) = Episodes.Snapshot();
        return new AlertSummary(unread.Length,
            unread.Count(x => x.Severity == AlertSeverity.Info),
            unread.Count(x => x.Severity == AlertSeverity.Aviso),
            unread.Count(x => x.Severity == AlertSeverity.Critica),
            all.FirstOrDefault(),
            unread.Sum(x => x.Count)) { Active = active, Monitoring = monitoring };
    }
}
