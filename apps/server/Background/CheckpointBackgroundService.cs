using Visionary.Server.Collaboration;

namespace Visionary.Server.Background;

/// <summary>
/// Periodically compacts dirty document rooms and flushes all remaining dirty
/// rooms during graceful shutdown.
/// </summary>
public sealed class CheckpointBackgroundService(
    DocumentRoomRegistry rooms,
    ILogger<CheckpointBackgroundService> logger
) : BackgroundService
{
    private static readonly TimeSpan SweepInterval = TimeSpan.FromSeconds(60);
    private static readonly TimeSpan ShutdownTimeout = TimeSpan.FromSeconds(30);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(SweepInterval);
        try
        {
            while (await timer.WaitForNextTickAsync(stoppingToken))
            {
                try
                {
                    await rooms.CheckpointAllAsync(stoppingToken);
                }
                catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
                {
                    break;
                }
                catch (Exception exception)
                {
                    logger.LogError(exception, "Periodic checkpoint sweep failed");
                }
            }
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { }
    }

    public override async Task StopAsync(CancellationToken cancellationToken)
    {
        await base.StopAsync(cancellationToken);
        using var timeout = new CancellationTokenSource(ShutdownTimeout);
        try
        {
            await rooms.CheckpointAllAsync(timeout.Token);
        }
        catch (OperationCanceledException)
        {
            logger.LogWarning(
                "Shutdown checkpoint did not complete within {Timeout}",
                ShutdownTimeout
            );
        }
        catch (Exception exception)
        {
            logger.LogError(exception, "Shutdown checkpoint failed");
        }
    }
}
