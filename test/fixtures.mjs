export const headers = {
  master: '年組番号,ID,許可した土曜券の枚数',
  parent: '完了時刻,年組番号,生徒氏名,入場予定人数',
  invite: '完了時刻,年組番号,生徒氏名,招待者1 氏名,招待者1 続柄,招待者2 氏名,招待者2 続柄',
  pins: 'ID,PIN'
};

export const example = {
  master: headers.master + '\n1102,A102,2',
  parent: headers.parent + '\n2026/06/01 10:00,1102,生徒甲,2',
  invite: headers.invite + '\n2026/06/01 11:00,1102,生徒甲,招待客Ａ,友人,招待客Ｂ,親戚',
  pins: headers.pins + '\n1001,P101\n1002,P102\n1003,P103'
};

// Synthetic only. Six grades × five classes × thirty students.
export function school() {
  const lines = Object.fromEntries(Object.entries(headers).map(([key, value]) => [key, [value]]));
  for (let i = 0; i < 900; i++) {
    const key = (1 + Math.floor(i / 150)) * 1000 + (1 + Math.floor(i / 30) % 5) * 100 + i % 30 + 1;
    const student = `2026/06/01 12:00:00,${key},架空生徒${key}`;
    lines.master.push(`${key},M${key},2`);
    lines.parent.push(student + ',2');
    lines.invite.push(`${student},客${key}甲,友人,客${key}乙,親戚`);
    for (let j = 0; j < 3; j++) {
      const n = String(i * 3 + j + 1).padStart(4, '0');
      lines.pins.push(`G${n},P${n}`);
    }
  }
  return Object.fromEntries(Object.entries(lines).map(([key, rows]) => [key, rows.join('\r\n')]));
}

