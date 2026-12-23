// 果園的樹枝與果子位置。寫死成算好的座標，畫面第一次出現就在正確位置，不用等程式量尺寸。

type Curve = [number, number, number, number, number, number, number, number];
type Spot = { x: number; y: number; branch: number };

const at = (c: Curve, t: number, axis: 0 | 1) => {
  const u = 1 - t;
  return u * u * u * c[axis] + 3 * u * u * t * c[2 + axis] + 3 * u * t * t * c[4 + axis] + t * t * t * c[6 + axis];
};
const path = (c: Curve) => `M${c[0]} ${c[1]} C${c[2]} ${c[3]} ${c[4]} ${c[5]} ${c[6]} ${c[7]}`;

/** x 是寬度的百分比，y 是像素 */
function plant(branches: [Curve, number[]][]) {
  const spots: Spot[] = branches.flatMap(([curve, ts], b) => ts.map((t, i) => ({ x: Math.round(at(curve, t, 0) * 10) / 10, y: Math.round(at(curve, t, 1)), branch: 14 + ((i * 37 + b * 13) % 4) * 9 })));
  return { paths: branches.map(([curve]) => path(curve)), spots };
}

export const WIDE = plant([
  [[102, 40, 75, 96, 45, 30, -2, 84], [0.08, 0.2, 0.32, 0.44, 0.56, 0.68, 0.8, 0.92]],
  [[102, 190, 82, 236, 62, 170, 44, 210], [0.08, 0.26, 0.44, 0.62, 0.8, 0.97]],
]);
export const NARROW = plant([
  [[106, 34, 70, 66, 40, 26, -6, 72], [0.16, 0.38, 0.6, 0.84]],
  [[-6, 168, 30, 150, 60, 196, 106, 160], [0.16, 0.38, 0.62, 0.84]],
]);
export const NAMES = ["小安", "阿哲", "小美", "Kevin", "阿凱", "Mia", "小魚", "阿寶", "Leo", "安安", "小雨", "阿文", "Nina", "大熊"];
