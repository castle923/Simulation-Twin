// 인라인 SVG 아이콘 세트. 문자열만 담아 DOM 없이도 로드된다.
const svg = (body, extra = '') =>
  `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"${extra}>${body}</svg>`;

export const icons = {
  logo: svg('<path d="M12 2.5 20.5 7v10L12 21.5 3.5 17V7Z"/><path d="M3.5 7 12 11.5 20.5 7"/><path d="M12 11.5v10"/><path d="M7.7 9.3v4.4l3 1.6" stroke-width="1.4"/>'),
  forklift: svg('<path d="M3 18V10h6l3 4v4"/><path d="M5 10V6h3"/><path d="M15.5 4v14h5.5"/><path d="M12 14h3.5"/><circle cx="6" cy="18.5" r="1.8"/><circle cx="11.5" cy="18.5" r="1.8"/>'),
  agf: svg('<path d="M3 18V10h9v8"/><path d="M15.5 4v14h5.5"/><path d="M12 14h3.5"/><path d="M6 10V7.5"/><circle cx="6" cy="6" r="1.4"/><path d="M5 13.5h4" stroke-width="1.3"/><circle cx="6" cy="18.5" r="1.8"/><circle cx="11" cy="18.5" r="1.8"/>'),
  amr: svg('<rect x="3" y="10" width="18" height="7" rx="2"/><path d="M8 10V7h8v3"/><path d="M10.5 7V5.5h3V7"/><circle cx="7" cy="19" r="1.5"/><circle cx="17" cy="19" r="1.5"/>'),
  worker: svg('<circle cx="12" cy="8" r="3"/><path d="M8 6.5c0-2.5 8-2.5 8 0"/><path d="M7.5 6.8h9"/><path d="M6 21v-2.5a6 6 0 0 1 12 0V21"/><path d="M10 14.5 12 17l2-2.5" stroke-width="1.3"/>'),
  truck: svg('<rect x="2" y="6" width="12" height="10" rx="1"/><path d="M14 9h4l3 3.5V16h-7"/><circle cx="6" cy="18" r="2"/><circle cx="17" cy="18" r="2"/>'),
  alertInfo: svg('<circle cx="12" cy="12" r="9"/><path d="M12 11v5"/><path d="M12 7.8v.2"/>'),
  alertWarn: svg('<path d="M12 3.5 21.5 20h-19Z"/><path d="M12 10v4.5"/><path d="M12 17.3v.2"/>'),
  alertDanger: svg('<path d="M8.2 2.8h7.6l5.4 5.4v7.6l-5.4 5.4H8.2l-5.4-5.4V8.2Z"/><path d="M12 7.5v5.5"/><path d="M12 16.3v.2"/>'),
  battery: svg('<rect x="2.5" y="7" width="17" height="10" rx="2"/><path d="M21.5 10.5v3"/><rect class="batt-fill" x="4.5" y="9" width="13" height="6" rx="1" fill="currentColor" stroke="none"/>'),
  play: svg('<path d="M7 4.5v15l12.5-7.5Z" fill="currentColor"/>'),
  pause: svg('<rect x="6" y="5" width="4" height="14" rx="1" fill="currentColor"/><rect x="14" y="5" width="4" height="14" rx="1" fill="currentColor"/>'),
  approve: svg('<path d="M4.5 12.5 9.5 17.5 19.5 6.5"/>'),
  reject: svg('<path d="M6 6l12 12M18 6 6 18"/>'),
  search: svg('<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/>'),
  layers: svg('<path d="M12 3 21 8l-9 5-9-5Z"/><path d="m3 12.5 9 5 9-5"/><path d="m3 16.5 9 5 9-5"/>'),
  camera: svg('<path d="M3 8.5h4l1.8-2.5h6.4L17 8.5h4V19H3Z"/><circle cx="12" cy="13.5" r="3.5"/>'),
  live: svg('<circle cx="12" cy="12" r="3" fill="currentColor"/><path d="M6.3 6.3a8 8 0 0 0 0 11.4M17.7 6.3a8 8 0 0 1 0 11.4"/>'),
  explode: svg('<rect x="9" y="9" width="6" height="6" rx="1"/><path d="M4 4h4M4 4v4M20 4h-4M20 4v4M4 20h4M4 20v-4M20 20h-4M20 20v-4"/>'),
  close: svg('<path d="M6 6l12 12M18 6 6 18"/>'),
  monitor: svg('<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/><path d="m7 12 3-3 2 2 4-4"/>'),
  move: svg('<rect x="4" y="4" width="7" height="7" rx="1"/><rect x="13" y="13" width="7" height="7" rx="1" stroke-dasharray="2 2"/><path d="M14 7h3v3M10 17H7v-3"/>'),
  chart: svg('<path d="M4 20V10M10 20V4M16 20v-7M21 20H3"/>'),
  bell: svg('<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15Z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>'),
  panel: svg('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16"/>'),
};
