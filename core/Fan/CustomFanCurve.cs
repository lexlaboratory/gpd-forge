// GPD Forge — editable percentages on a fixed, ordered temperature grid. GPL-3.0-or-later.
namespace GpdForge.Fan;

public sealed record CustomFanCurve(int P40, int P55, int P70, int P80, int P85)
{
    // Keep the curve at or above Quiet, including between knots, and force full duty at 90 °C.
    public bool IsValid() => P40 >= 16 && P55 >= 29 && P70 >= 52 && P80 >= 75 && P85 >= 93 &&
        P40 <= P55 && P55 <= P70 && P70 <= P80 && P80 <= P85 && P85 <= 100;

    private static CurvePoint Point(int temp, int percent) =>
        new(temp, (int)Math.Round(percent * 255.0 / 100, MidpointRounding.AwayFromZero));

    [System.Text.Json.Serialization.JsonIgnore]
    public IReadOnlyList<CurvePoint> Points => [
        Point(40, P40), Point(55, P55), Point(70, P70), Point(80, P80), Point(85, P85), new(90, 255)
    ];
}
