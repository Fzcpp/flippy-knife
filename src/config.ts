export type ModeId = 'combo' | 'target' | 'arcade' | 'climb';

export interface KnifeDef {
  id: string;
  model: string;
  name: string;
  cost: number;
  weight: number;
  coinValue: number;
  bladeLength: number;
  accent: string;
  desc: string;
}

export const KNIVES: KnifeDef[] = [
  { id: 'kitchen', model: 'classic', name: '厨刀', cost: 0, weight: 1.0, coinValue: 1, bladeLength: 0.76, accent: '#dbe7ef', desc: '轻巧均衡，从树桩开始的第一把刀' },
  { id: 'kukri', model: 'kukri', name: '库克里', cost: 200, weight: 1.4, coinValue: 1, bladeLength: 0.66, accent: '#e8e2c8', desc: '短而厚实，落点稳定' },
  { id: 'ninja', model: 'ninja', name: '忍者刀', cost: 550, weight: 0.8, coinValue: 1, bladeLength: 0.90, accent: '#93a6c4', desc: '极轻，一甩就是两圈' },
  { id: 'machete', model: 'machete', name: '砍蔗刀', cost: 1100, weight: 2.2, coinValue: 2, bladeLength: 0.88, accent: '#c8d8c0', desc: '刀身宽大，更容易扎进目标' },
  { id: 'butcher', model: 'butcher', name: '屠夫刀', cost: 1800, weight: 2.0, coinValue: 2, bladeLength: 0.76, accent: '#f0a49b', desc: '厚重宽刃，靶场得分利器' },
  { id: 'survival', model: 'survival', name: '求生刀', cost: 2600, weight: 1.3, coinValue: 2, bladeLength: 0.82, accent: '#a8c07a', desc: '野外老手的首选' },
  { id: 'dagger', model: 'dagger', name: '匕首', cost: 3800, weight: 0.7, coinValue: 3, bladeLength: 0.52, accent: '#c8b0f0', desc: '又轻又小，连击翻倍的宠儿' },
  { id: 'gold', model: 'gold', name: '黄金之刃', cost: 5200, weight: 1.7, coinValue: 3, bladeLength: 0.82, accent: '#ffd15c', desc: '金色传说，三倍金币收益' },
];

export interface ModeDef {
  id: ModeId;
  name: string;
  en: string;
  glyph: string;
  desc: string;
  hint: string;
}

export const MODES: ModeDef[] = [
  { id: 'combo', name: '连击', en: 'COMBO', glyph: '↻', desc: '原地翻刀，攒满连击条得分翻倍', hint: '向上拖动，刀尖朝下时落回树桩' },
  { id: 'target', name: '靶心', en: 'TARGET', glyph: '◎', desc: '命中右侧彩环，越靠近靶心分越高', hint: '从左桩甩向右靶，注意靶子换高度' },
  { id: 'arcade', name: '闯关', en: 'ARCADE', glyph: '▤', desc: '一路向右，落在书架上继续前进', hint: '可以跳过平台，落空也不会清空分数' },
  { id: 'climb', name: '攀爬', en: 'CLIMB', glyph: '⇅', desc: '左右树干交替上攀，直达宝箱', hint: '贴着树干横向甩，落空要从头再来' },
];

export const PHYSICS = {
  gravity: 12,
  forceScale: 3.4,
  spinBase: 9,
  spinScale: 2.2,
  maxDrag: 3.8,
  maxSpeed: 13,
  linearDrag: 0.045,
  angularDrag: 0.035,
};

/** 世界坐标：Y 向上，刀在 XY 平面翻转，镜头看向 -Z。 */
export const WORLD = {
  groundY: -3.2,
  comboStumpX: 0.4,
  comboStumpY: -2.3,
  targetX: 2.6,
  targetY: 0.2,
  launchStumpX: -2.2,
  launchStumpY: -2.9,
  climbLeft: -2.1,
  climbRight: 2.1,
  climbHeightStep: 1.0,
  climbTop: 8.2,
};
