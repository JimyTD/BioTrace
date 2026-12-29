import type { Grade } from "../../components/clear-print/paper";

type Occurrence = {
  photo: string;
  trip: string;
  date: string;
  time: string;
  place: string;
};

export type Specimen = Occurrence & {
  id: string;
  rowKey: string;
  name: string;
  scientific: string;
  grade: Grade;
  blurb: string;
  habitat: string;
  habit: string;
  season: string;
  order: string;
  family: string;
  notes: string;
  occurrences: Occurrence[];
};

export const trip = "山林里的九月";
export const pendingId = "butterfly";
export const cover = "/themes/_demo/demo-photo-trail.jpg";

function entry(
  fields: Omit<Specimen, "photo" | "trip" | "rowKey" | "occurrences">,
  history: Omit<Occurrence, "photo">[] = [],
): Specimen {
  const photo = `/themes/_demo/demo-photo-${fields.id}.jpg`;
  const current = { photo, trip, date: fields.date, time: fields.time, place: fields.place };
  return { ...fields, photo, trip, rowKey: fields.id, occurrences: [current, ...history.map(record => ({ ...record, photo }))] };
}

export const album = [
  entry({
    id: "dragonfly", name: "红蜻", scientific: "Crocothemis servilia", grade: "XR",
    date: "2026.09.18", time: "16:42", place: "山脚水塘",
    blurb: "最后一束阳光落在芦苇上，照亮了它细密的翅脉，也照亮了那一截鲜红的尾巴。",
    habitat: "水塘岸边，稀疏的芦苇探出水面。", habit: "从枯茎起飞绕一小圈，又落回原处。", season: "初秋的傍晚，水面还有阳光。",
    order: "蜻蜓目", family: "蜻科", notes: "侧面能看清红色腹部和透明双翅，逆光下翅脉尤其清楚。",
  }, [
    { trip: "西溪看水", date: "2026.07.03", time: "09:25", place: "芦苇荡" },
    { trip: "夏日漫游", date: "2025.06.12", time: "17:10", place: "湖畔栈道" },
  ]),
  entry({
    id: "butterfly", name: "眼蝶", scientific: "Satyrinae", grade: "SSR",
    date: "2026.09.18", time: "15:26", place: "林间小径",
    blurb: "它收起翅膀，停在一团紫花上。翅尖的黑色圆斑里，有一点像露珠一样的白。",
    habitat: "步道边一小块向阳的草地。", habit: "贴着草尖飞行，在花上短暂停留。", season: "九月，林缘的紫花还开着。",
    order: "鳞翅目", family: "蛱蝶科", notes: "前翅上有带白点的眼斑，后翅腹面带细碎波纹。只拍到合翅的一面。",
  }),
  entry({
    id: "squirrel", name: "松鼠", scientific: "Sciuridae", grade: "R",
    date: "2026.09.18", time: "11:18", place: "林荫坡道",
    blurb: "头顶传来一阵细响。抬头时，一只松鼠正趴在横枝上，长尾巴顺着树枝垂下来。",
    habitat: "步道上方相连的树冠。", habit: "沿粗枝移动，听见脚步声后停下来张望。", season: "初秋，树叶还是一片浓绿。",
    order: "啮齿目", family: "松鼠科", notes: "可见蓬松的长尾和浅色腹部，背光使毛色难以判断。",
  }, [{ trip: "周末，去公园", date: "2026.08.09", time: "08:55", place: "植物园" }]),
  entry({
    id: "mushroom", name: "伞菌", scientific: "Agaricales", grade: "N",
    date: "2026.09.17", time: "14:07", place: "溪谷步道",
    blurb: "落叶间挤着一簇蜂蜜色的小伞。雨刚停，菌盖上还留着几粒水珠。",
    habitat: "林下堆积的湿落叶和朽木旁。", habit: "大小不同的子实体紧挨着长成一丛。", season: "连续下雨后的九月午后。",
    order: "伞菌目", family: "", notes: "只拍到了菌盖和部分菌柄，缺少菌褶等细节。",
  }),
  entry({
    id: "bird", name: "红耳鹎", scientific: "Pycnonotus jocosus", grade: "SR",
    date: "2026.09.17", time: "07:39", place: "山脚林缘",
    blurb: "晨雾还没有散。细枝上那一撮竖起的黑冠，在浅灰色的天空前格外分明。",
    habitat: "林缘开阔地的高枝。", habit: "停在枝头鸣叫，随后飞入树丛。", season: "清晨，山脚有薄雾。",
    order: "雀形目", family: "鹎科", notes: "黑色高冠、白颊和脸侧红斑都清晰可见。",
  }, [{ trip: "南方的夏天", date: "2026.08.14", time: "08:02", place: "白云山" }]),
];

export const serial = (value: number) => String(value).padStart(2, "0");
