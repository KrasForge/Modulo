/** Size of the plots, and where a value lies in them. */
export const W = 640, H = 220, LEFT = 60, RIGHT = 12, TOP = 12, BOTTOM = 26;
export const px = (value: number, [low, high]: readonly [number, number]) => LEFT + ((value - low) / (high - low || 1)) * (W - LEFT - RIGHT);
export const py = (value: number, high: number) => H - BOTTOM - (value / (high || 1)) * (H - TOP - BOTTOM);

const nice = (most: number) => { const power = 10 ** Math.floor(Math.log10(most)); return [1, 2, 5, 10].map((n) => n * power).find((n) => n >= most) ?? most; };
/** The top of an axis: a round number, for counts and for shares below 1. */
export const ceiling = (values: readonly number[]) => { const most = Math.max(0, ...values); return most > 0 ? nice(most) : 1; };
