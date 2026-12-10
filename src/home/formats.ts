export interface Format { id: string; name: string; mm: [number, number] }
/** Page sizes to start from (one page, millimetres). */
export const FORMATS: Format[] = [
  { id: "p34", name: "Dọc 3:4", mm: [210, 280] },
  { id: "a4", name: "A4 dọc", mm: [210, 297] },
  { id: "a5", name: "A5 dọc", mm: [148, 210] },
  { id: "p57", name: "Dọc nhỏ", mm: [150, 210] },
  { id: "sq", name: "Vuông", mm: [200, 200] },
  { id: "sql", name: "Vuông lớn", mm: [300, 300] },
  { id: "l43", name: "Ngang 4:3", mm: [280, 210] },
  { id: "a4l", name: "A4 ngang", mm: [297, 210] },
];
