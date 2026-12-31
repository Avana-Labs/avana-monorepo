/** Country flags drawn on a 24 × 24 square, shared by the language and currency menus (each clips its own circle). */

/** A five-point star centred on (cx, cy) with outer radius r. */
const star = (cx: number, cy: number, r: number) => {
  const points: string[] = []
  for (let i = 0; i < 10; i += 1) {
    const radius = i % 2 === 0 ? r : r * 0.4
    const angle = (Math.PI / 5) * i - Math.PI / 2
    points.push(`${(cx + radius * Math.cos(angle)).toFixed(2)} ${(cy + radius * Math.sin(angle)).toFixed(2)}`)
  }
  return `M${points.join("L")}Z`
}

const stripes = (colors: readonly string[], vertical = false) => {
  const size = 24 / colors.length
  return colors.map((fill, index) =>
    vertical ? (
      <rect key={index} x={index * size} width={size} height="24" fill={fill} />
    ) : (
      <rect key={index} y={index * size} width="24" height={size} fill={fill} />
    ),
  )
}

export const COUNTRY_FLAGS = {
  DE: () => <>{stripes(["#1f1f1f", "#dd2c2c", "#f5c518"])}</>,
  NL: () => <>{stripes(["#ae1c28", "#ffffff", "#21468b"])}</>,
  RU: () => <>{stripes(["#ffffff", "#1c57a7", "#d52b1e"])}</>,
  FR: () => <>{stripes(["#1f4ba5", "#ffffff", "#e1343f"], true)}</>,
  ES: () => (
    <>
      <rect width="24" height="24" fill="#c60b1e" />
      <rect y="6" width="24" height="12" fill="#ffc400" />
    </>
  ),
  TR: () => (
    <>
      <rect width="24" height="24" fill="#e30a17" />
      <circle cx="10" cy="12" r="5" fill="#ffffff" />
      <circle cx="11.3" cy="12" r="4" fill="#e30a17" />
      <polygon
        fill="#ffffff"
        points="15.5,12 17.9,11.2 17.9,8.7 19.4,10.7 21.8,9.9 20.3,12 21.8,14.1 19.4,13.3 17.9,15.3 17.9,12.8"
      />
    </>
  ),
  SA: () => (
    <>
      <rect width="24" height="24" fill="#006c35" />
      <rect x="6" y="9" width="12" height="1.4" rx="0.7" fill="#ffffff" />
      <rect x="6" y="14" width="11" height="1" rx="0.5" fill="#ffffff" />
      <rect x="16.5" y="13.4" width="1" height="2.2" fill="#ffffff" />
    </>
  ),
  AE: () => (
    <>
      {stripes(["#00732f", "#ffffff", "#1f1f1f"])}
      <rect width="7" height="24" fill="#ff0000" />
    </>
  ),
  MX: () => (
    <>
      {stripes(["#006847", "#ffffff", "#ce1126"], true)}
      <circle cx="12" cy="12" r="2" fill="#8c5a2b" />
    </>
  ),
  TW: () => (
    <>
      <rect width="24" height="24" fill="#de1f3f" />
      <rect width="12.5" height="12" fill="#1f2f9a" />
      <circle cx="6.8" cy="6.6" r="2.9" fill="#ffffff" />
      <circle cx="6.8" cy="6.6" r="2" fill="#1f2f9a" />
      <circle cx="6.8" cy="6.6" r="1.6" fill="#ffffff" />
    </>
  ),
  BD: () => (
    <>
      <rect width="24" height="24" fill="#006a4e" />
      <circle cx="10.8" cy="12" r="4.8" fill="#f42a41" />
    </>
  ),
  PK: () => (
    <>
      <rect width="24" height="24" fill="#01411c" />
      <rect width="6" height="24" fill="#ffffff" />
      <circle cx="14.6" cy="12.4" r="4.6" fill="#ffffff" />
      <circle cx="16" cy="11.2" r="4" fill="#01411c" />
      <path d={star(17.4, 9.6, 1.5)} fill="#ffffff" />
    </>
  ),
  IR: () => (
    <>
      {stripes(["#239f40", "#ffffff", "#da0000"])}
      <circle cx="12" cy="12" r="1.8" fill="none" stroke="#da0000" strokeWidth="0.9" />
    </>
  ),
  KE: () => (
    <>
      {stripes(["#1f1f1f", "#bb0000", "#006600"])}
      <rect y="7.6" width="24" height="0.8" fill="#ffffff" />
      <rect y="15.6" width="24" height="0.8" fill="#ffffff" />
      <ellipse cx="12" cy="12" rx="2.6" ry="5" fill="#bb0000" />
      <ellipse cx="12" cy="12" rx="1" ry="3.6" fill="#1f1f1f" />
    </>
  ),
  VN: () => (
    <>
      <rect width="24" height="24" fill="#da251d" />
      <path d={star(12, 12.4, 5)} fill="#ffcd00" />
    </>
  ),
  NG: () => <>{stripes(["#008751", "#ffffff", "#008751"], true)}</>,
  IT: () => <>{stripes(["#009246", "#ffffff", "#ce2b37"], true)}</>,
  TH: () => (
    <>
      <rect width="24" height="24" fill="#a51931" />
      <rect y="4" width="24" height="16" fill="#f4f5f8" />
      <rect y="8" width="24" height="8" fill="#2d2a4a" />
    </>
  ),
  PL: () => <>{stripes(["#ffffff", "#dc143c"])}</>,
  UA: () => <>{stripes(["#0057b7", "#ffd700"])}</>,
  IL: () => (
    <>
      <rect width="24" height="24" fill="#ffffff" />
      <rect y="3.4" width="24" height="2.6" fill="#0038b8" />
      <rect y="18" width="24" height="2.6" fill="#0038b8" />
      <path
        d="M12 8.2l3.3 5.7H8.7zM12 15.8l-3.3-5.7h6.6z"
        fill="none"
        stroke="#0038b8"
        strokeWidth="0.8"
        strokeLinejoin="round"
      />
    </>
  ),
  AF: () => <>{stripes(["#000000", "#d32011", "#007a36"], true)}</>,
  AL: () => (
    <>
      <rect width="24" height="24" fill="#e41e20" />
      <ellipse cx="12" cy="12" rx="1.6" ry="4.6" fill="#000000" />
      <path d="M12 9 L5.5 6.5 L7 10 L5.5 11 L8 12.5 L12 12 Z" fill="#000000" />
      <path d="M12 9 L18.5 6.5 L17 10 L18.5 11 L16 12.5 L12 12 Z" fill="#000000" />
      <polygon points="10.6,16 12,19 13.4,16" fill="#000000" />
    </>
  ),
  AO: () => (
    <>
      {stripes(["#cc092f", "#000000"])}
      <path d="M9.2 8.6 A4.4 4.4 0 1 0 15.6 10" fill="none" stroke="#ffcb00" strokeWidth="1.2" />
      <path d="M9.5 15.5 L15.5 9" stroke="#ffcb00" strokeWidth="1.1" />
      <path d={star(11.6, 9.8, 1.2)} fill="#ffcb00" />
    </>
  ),
  AZ: () => (
    <>
      {stripes(["#00b5e2", "#ef3340", "#509e2f"])}
      <circle cx="11.4" cy="12" r="2.4" fill="#ffffff" />
      <circle cx="12.1" cy="12" r="1.9" fill="#ef3340" />
      <path d={star(14.3, 12, 1)} fill="#ffffff" />
    </>
  ),
  BA: () => (
    <>
      <rect width="24" height="24" fill="#002395" />
      <polygon points="7,2 19,2 19,22" fill="#fecb00" />
      {[0, 1, 2, 3, 4].map((i) => (
        <path key={i} d={star(5.6 + i * 2.6, 3.2 + i * 4.2, 1)} fill="#ffffff" />
      ))}
    </>
  ),
  BH: () => (
    <>
      <rect width="24" height="24" fill="#ce1126" />
      <polygon
        points="0,0 8,0 11,2.4 8,4.8 11,7.2 8,9.6 11,12 8,14.4 11,16.8 8,19.2 11,21.6 8,24 0,24"
        fill="#ffffff"
      />
    </>
  ),
  BI: () => (
    <>
      <polygon points="0,0 24,0 12,12" fill="#ce1126" />
      <polygon points="0,24 24,24 12,12" fill="#ce1126" />
      <polygon points="0,0 0,24 12,12" fill="#1eb53a" />
      <polygon points="24,0 24,24 12,12" fill="#1eb53a" />
      <path d="M0 0 L24 24 M24 0 L0 24" stroke="#ffffff" strokeWidth="2.6" />
      <circle cx="12" cy="12" r="4.6" fill="#ffffff" />
      <path d={star(12, 10.2, 1.1)} fill="#ce1126" />
      <path d={star(10.4, 13.1, 1.1)} fill="#ce1126" />
      <path d={star(13.6, 13.1, 1.1)} fill="#ce1126" />
    </>
  ),
  BN: () => (
    <>
      <rect width="24" height="24" fill="#f7e017" />
      <polygon points="0,5 24,13 24,19 0,11" fill="#ffffff" />
      <polygon points="0,11 24,19 24,23 0,15" fill="#000000" />
      <path d="M8.5 11.5 A3.5 3.5 0 0 0 15.5 11.5" fill="none" stroke="#cf1126" strokeWidth="1.1" />
      <rect x="11.4" y="8" width="1.2" height="6" fill="#cf1126" />
      <polygon points="10.4,8 13.6,8 12,6.6" fill="#cf1126" />
    </>
  ),
  BO: () => <>{stripes(["#d52b1e", "#f9e300", "#007934"])}</>,
  BS: () => (
    <>
      {stripes(["#00abc9", "#fae042", "#00abc9"])}
      <polygon points="0,0 11,12 0,24" fill="#000000" />
    </>
  ),
  BW: () => (
    <>
      <rect width="24" height="24" fill="#75aadb" />
      <rect y="9" width="24" height="6" fill="#ffffff" />
      <rect y="10.2" width="24" height="3.6" fill="#000000" />
    </>
  ),
  BZ: () => (
    <>
      <rect width="24" height="24" fill="#003f87" />
      <rect width="24" height="3" fill="#ce1126" />
      <rect y="21" width="24" height="3" fill="#ce1126" />
      <circle cx="12" cy="12" r="5" fill="#ffffff" />
      <circle cx="12" cy="12" r="4.2" fill="none" stroke="#3a7728" strokeWidth="0.8" />
      <circle cx="12" cy="12" r="1.6" fill="#7b5a3a" />
    </>
  ),
  CD: () => (
    <>
      <rect width="24" height="24" fill="#007fff" />
      <polygon points="0,19 19,0 24,0 24,5 5,24 0,24" fill="#f7d618" />
      <polygon points="0,21 21,0 24,0 24,3 3,24 0,24" fill="#ce1021" />
      <path d={star(6.5, 7, 2.6)} fill="#f7d618" />
    </>
  ),
  CH: () => (
    <>
      <rect width="24" height="24" fill="#da291c" />
      <rect x="10" y="5.5" width="4" height="13" fill="#ffffff" />
      <rect x="5.5" y="10" width="13" height="4" fill="#ffffff" />
    </>
  ),
  CL: () => (
    <>
      <rect width="24" height="12" fill="#ffffff" />
      <rect y="12" width="24" height="12" fill="#d52b1e" />
      <rect width="10" height="12" fill="#0039a6" />
      <path d={star(6.5, 8, 2.4)} fill="#ffffff" />
    </>
  ),
  CM: () => (
    <>
      {stripes(["#007a5e", "#ce1126", "#fcd116"], true)}
      <path d={star(12, 12.3, 2.6)} fill="#fcd116" />
    </>
  ),
  CR: () => (
    <>
      <rect width="24" height="24" fill="#002b7f" />
      <rect y="6" width="24" height="12" fill="#ffffff" />
      <rect y="9" width="24" height="6" fill="#ce1126" />
    </>
  ),
  CV: () => (
    <>
      <rect width="24" height="24" fill="#003893" />
      <rect y="12.5" width="24" height="5" fill="#ffffff" />
      <rect y="14" width="24" height="2" fill="#cf2027" />
      {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => {
        const a = (i / 10) * Math.PI * 2
        return <path key={i} d={star(9 + 4 * Math.sin(a), 15 - 4 * Math.cos(a), 0.8)} fill="#f7d116" />
      })}
    </>
  ),
  DJ: () => (
    <>
      {stripes(["#6ab2e7", "#12ad2b"])}
      <polygon points="0,0 13,12 0,24" fill="#ffffff" />
      <path d={star(6, 12, 2)} fill="#d7141a" />
    </>
  ),
  DO: () => (
    <>
      <rect width="12" height="12" fill="#002d62" />
      <rect x="12" width="12" height="12" fill="#ce1126" />
      <rect y="12" width="12" height="12" fill="#ce1126" />
      <rect x="12" y="12" width="12" height="12" fill="#002d62" />
      <rect x="10" width="4" height="24" fill="#ffffff" />
      <rect y="10" width="24" height="4" fill="#ffffff" />
      <circle cx="12" cy="12" r="1.8" fill="#ffffff" stroke="#1e7c3a" strokeWidth="0.6" />
    </>
  ),
  DZ: () => (
    <>
      {stripes(["#006233", "#ffffff"], true)}
      <path d="M15.235 8.73 A4.6 4.6 0 1 0 15.235 15.27 A3.8 3.8 0 1 1 15.235 8.73 Z" fill="#d21034" />
      <path d={star(14.6, 12, 1.8)} fill="#d21034" />
    </>
  ),
  EG: () => (
    <>
      {stripes(["#ce1126", "#ffffff", "#000000"])}
      <path d="M12 9 L9.5 10 L10.5 14.5 L13.5 14.5 L14.5 10 Z" fill="#c09300" />
    </>
  ),
  ER: () => (
    <>
      {stripes(["#12ad2b", "#4189dd"])}
      <polygon points="0,0 24,12 0,24" fill="#ea0437" />
      <circle cx="7" cy="12" r="3.2" fill="none" stroke="#ffc726" strokeWidth="0.9" />
      <rect x="6.6" y="9.5" width="0.8" height="5" fill="#ffc726" />
    </>
  ),
  GH: () => (
    <>
      {stripes(["#ce1126", "#fcd116", "#006b3f"])}
      <path d={star(12, 12.3, 3.2)} fill="#000000" />
    </>
  ),
  GM: () => (
    <>
      <rect width="24" height="24" fill="#ce1126" />
      <rect y="12" width="24" height="12" fill="#3a7728" />
      <rect y="8.2" width="24" height="7.6" fill="#ffffff" />
      <rect y="9.2" width="24" height="5.6" fill="#0c1c8c" />
    </>
  ),
  GN: () => <>{stripes(["#ce1126", "#fcd116", "#009460"], true)}</>,
  GT: () => (
    <>
      {stripes(["#4997d0", "#ffffff", "#4997d0"], true)}
      <circle cx="12" cy="12" r="2.6" fill="none" stroke="#3a7728" strokeWidth="0.8" />
      <circle cx="12" cy="11.6" r="1" fill="#4997d0" />
    </>
  ),
  HN: () => (
    <>
      {stripes(["#0073cf", "#ffffff", "#0073cf"])}
      <path d={star(12, 12, 1.1)} fill="#0073cf" />
      <path d={star(8.6, 10.6, 1.1)} fill="#0073cf" />
      <path d={star(8.6, 13.4, 1.1)} fill="#0073cf" />
      <path d={star(15.4, 10.6, 1.1)} fill="#0073cf" />
      <path d={star(15.4, 13.4, 1.1)} fill="#0073cf" />
    </>
  ),
  HT: () => (
    <>
      {stripes(["#00209f", "#d21034"])}
      <rect x="8" y="9" width="8" height="6" fill="#ffffff" />
      <polygon points="12,10 10,14 14,14" fill="#016a16" />
    </>
  ),
  JM: () => (
    <>
      <rect width="24" height="24" fill="#009b3a" />
      <polygon points="0,0 12,12 0,24" fill="#000000" />
      <polygon points="24,0 12,12 24,24" fill="#000000" />
      <path d="M0 0 L24 24 M24 0 L0 24" stroke="#fed100" strokeWidth="3" />
    </>
  ),
  JO: () => (
    <>
      {stripes(["#000000", "#ffffff", "#007a3d"])}
      <polygon points="0,0 13,12 0,24" fill="#ce1126" />
      <path d={star(5, 12, 1.8)} fill="#ffffff" />
    </>
  ),
  KG: () => (
    <>
      <rect width="24" height="24" fill="#e8112d" />
      {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19].map((i) => {
        const a = (i / 20) * Math.PI * 2
        return (
          <path
            key={i}
            d={`M${12 + 3.6 * Math.sin(a)} ${12 - 3.6 * Math.cos(a)} L${12 + 6 * Math.sin(a)} ${12 - 6 * Math.cos(a)}`}
            stroke="#ffef00"
            strokeWidth="0.9"
          />
        )
      })}
      <circle cx="12" cy="12" r="3.6" fill="#ffef00" />
      <circle cx="12" cy="12" r="2.2" fill="#e8112d" />
      <path d="M10 11 L14 11 M10 13 L14 13" stroke="#ffef00" strokeWidth="0.5" />
    </>
  ),
  KH: () => (
    <>
      <rect width="24" height="24" fill="#032ea1" />
      <rect y="6" width="24" height="12" fill="#e00025" />
      <polygon
        points="7,15.5 17,15.5 16,14 15,14 15,12 14,12 13.4,9 12,7.5 10.6,9 10,12 9,12 9,14 8,14"
        fill="#ffffff"
      />
    </>
  ),
  KM: () => (
    <>
      {stripes(["#ffc61e", "#ffffff", "#ce1126", "#3a75c4"])}
      <polygon points="0,0 12,12 0,24" fill="#3d8e33" />
      <circle cx="5" cy="12" r="3.4" fill="#ffffff" />
      <circle cx="6.2" cy="11.4" r="3" fill="#3d8e33" />
      {[0, 1, 2, 3].map((i) => (
        <path key={i} d={star(7, 9.6 + i * 1.6, 0.55)} fill="#ffffff" />
      ))}
    </>
  ),
  KW: () => (
    <>
      {stripes(["#007a3d", "#ffffff", "#ce1126"])}
      <polygon points="0,0 7,8 7,16 0,24" fill="#000000" />
    </>
  ),
  KY: () => (
    <>
      <rect width="24" height="24" fill="#012169" />
      <path d="M0 0 L12 12 M12 0 L0 12" stroke="#ffffff" strokeWidth="2.4" />
      <path d="M0 0 L12 12 M12 0 L0 12" stroke="#c8102e" strokeWidth="0.8" />
      <rect x="4.5" width="3" height="12" fill="#ffffff" />
      <rect y="4.5" width="12" height="3" fill="#ffffff" />
      <rect x="5.2" width="1.6" height="12" fill="#c8102e" />
      <rect y="5.2" width="12" height="1.6" fill="#c8102e" />
      <path d="M15 11 L20 11 L20 15 Q17.5 18 15 15 Z" fill="#ffffff" />
      <rect x="15" y="11" width="5" height="1.4" fill="#c8102e" />
    </>
  ),
  KZ: () => (
    <>
      <rect width="24" height="24" fill="#00afca" />
      <circle cx="12" cy="10" r="3" fill="#fec50c" />
      <path d="M6.5 14.5 Q12 12 17.5 14.5 Q12 14.6 6.5 14.5 Z" fill="#fec50c" />
      <rect x="3" y="2" width="1.2" height="20" fill="#fec50c" />
    </>
  ),
  LA: () => (
    <>
      <rect width="24" height="24" fill="#ce1126" />
      <rect y="6" width="24" height="12" fill="#002868" />
      <circle cx="12" cy="12" r="4" fill="#ffffff" />
    </>
  ),
  LK: () => (
    <>
      <rect width="24" height="24" fill="#ffb700" />
      <rect x="1.5" y="1.5" width="3.5" height="21" fill="#005f56" />
      <rect x="5" y="1.5" width="3.5" height="21" fill="#ff5b00" />
      <rect x="10" y="1.5" width="12.5" height="21" fill="#8d153a" />
      <ellipse cx="16" cy="12" rx="3" ry="3.6" fill="#ffb700" />
    </>
  ),
  LR: () => (
    <>
      {stripes(["#bf0a30", "#ffffff", "#bf0a30", "#ffffff", "#bf0a30", "#ffffff", "#bf0a30", "#ffffff", "#bf0a30", "#ffffff", "#bf0a30"])}
      <rect width="11" height="10.9" fill="#002868" />
      <path d={star(5.5, 5.6, 3.2)} fill="#ffffff" />
    </>
  ),
  LY: () => (
    <>
      {stripes(["#e70013", "#1f1f1f", "#1f1f1f", "#239e46"])}
      <circle cx="11" cy="12" r="3.4" fill="#ffffff" />
      <circle cx="12" cy="12" r="2.8" fill="#1f1f1f" />
      <path d={star(14.6, 12, 1.5)} fill="#ffffff" />
    </>
  ),
  MA: () => (
    <>
      <rect width="24" height="24" fill="#c1272d" />
      <path d="M12 6.5L15.2 16.4L6.8 10.3H17.2L8.8 16.4Z" fill="none" stroke="#006233" strokeWidth="1" strokeLinejoin="round" />
    </>
  ),
  MD: () => (
    <>
      {stripes(["#0046ae", "#ffd200", "#cc092f"], true)}
      <ellipse cx="12" cy="12" rx="2.2" ry="3" fill="#b07e2a" />
      <rect x="11" y="11" width="2" height="2.4" fill="#cc092f" />
    </>
  ),
  MG: () => (
    <>
      <rect width="8" height="24" fill="#ffffff" />
      <rect x="8" width="16" height="12" fill="#fc3d32" />
      <rect x="8" y="12" width="16" height="12" fill="#007e3a" />
    </>
  ),
  MK: () => (
    <>
      <rect width="24" height="24" fill="#d20000" />
      <g fill="#ffe600">
        {["12,12 10,0 14,0", "12,12 10,24 14,24", "12,12 0,10 0,14", "12,12 24,10 24,14", "12,12 0,2 2,0", "12,12 22,0 24,2", "12,12 0,22 2,24", "12,12 22,24 24,22"].map((points) => (
          <polygon key={points} points={points} />
        ))}
      </g>
      <circle cx="12" cy="12" r="3.4" fill="#d20000" />
      <circle cx="12" cy="12" r="2.8" fill="#ffe600" />
    </>
  ),
  MM: () => (
    <>
      {stripes(["#fecb00", "#34b233", "#ea2839"])}
      <path d={star(12, 12.8, 7)} fill="#ffffff" />
    </>
  ),
  MN: () => (
    <>
      {stripes(["#c4272f", "#015197", "#c4272f"], true)}
      <g fill="#f9cf02">
        <circle cx="4" cy="6.5" r="1.1" />
        <circle cx="4" cy="9.4" r="1.2" />
        <rect x="2.6" y="11.2" width="2.8" height="0.8" />
        <rect x="1.8" y="12.6" width="0.8" height="6.4" />
        <rect x="5.4" y="12.6" width="0.8" height="6.4" />
        <circle cx="4" cy="15.8" r="1.2" />
        <rect x="2.6" y="18.2" width="2.8" height="0.8" />
      </g>
    </>
  ),
  MR: () => (
    <>
      <rect width="24" height="24" fill="#00a95c" />
      <rect width="24" height="3.6" fill="#d01c1f" />
      <rect y="20.4" width="24" height="3.6" fill="#d01c1f" />
      <circle cx="12" cy="11" r="6" fill="#ffd700" />
      <circle cx="12" cy="8.6" r="6" fill="#00a95c" />
      <path d={star(12, 9.2, 2.2)} fill="#ffd700" />
    </>
  ),
  MW: () => (
    <>
      {stripes(["#1f1f1f", "#ce1126", "#339e35"])}
      <path d="M8 8A4 4 0 0 1 16 8Z" fill="#ce1126" />
      <g fill="#ce1126">
        {[-60, -30, 0, 30, 60].map((angle) => (
          <rect key={angle} x="11.6" y="1.6" width="0.8" height="2" transform={`rotate(${angle} 12 8)`} />
        ))}
      </g>
    </>
  ),
  MZ: () => (
    <>
      <rect width="24" height="24" fill="#ffffff" />
      <rect width="24" height="7.5" fill="#007168" />
      <rect y="8.5" width="24" height="7" fill="#1f1f1f" />
      <rect y="16.5" width="24" height="7.5" fill="#fce100" />
      <polygon points="0,0 11,12 0,24" fill="#d21034" />
      <path d={star(4.5, 12, 3.2)} fill="#fce100" />
    </>
  ),
  NA: () => (
    <>
      <rect width="24" height="24" fill="#009543" />
      <polygon points="0,0 24,0 0,24" fill="#003580" />
      <polygon points="19,0 24,0 24,5 5,24 0,24 0,19" fill="#ffffff" />
      <polygon points="21,0 24,0 24,3 3,24 0,24 0,21" fill="#d21034" />
      <circle cx="6" cy="6" r="2.6" fill="#ffce00" />
    </>
  ),
  NI: () => (
    <>
      {stripes(["#0067c6", "#ffffff", "#0067c6"])}
      <polygon points="12,9.6 14.6,14 9.4,14" fill="#4a9e3c" stroke="#e5b81c" strokeWidth="0.6" />
    </>
  ),
  NP: () => (
    <>
      <path d="M5 1.5L18.5 11.5H10.5L18.5 22.5H5Z" fill="#003893" />
      <path d="M6.2 3.6L15.4 10.4H8.2L16 21.3H6.2Z" fill="#dc143c" />
      <circle cx="8.8" cy="7.8" r="1.5" fill="#ffffff" />
      <circle cx="8.8" cy="7.1" r="1.3" fill="#dc143c" />
      <circle cx="9.2" cy="17" r="1.8" fill="#ffffff" />
    </>
  ),
  NZ: () => (
    <>
      <rect width="24" height="24" fill="#012169" />
      <path d="M0 0L12 12M12 0L0 12" stroke="#ffffff" strokeWidth="2.4" />
      <path d="M0 0L12 12M12 0L0 12" stroke="#c8102e" strokeWidth="0.8" />
      <rect x="4.6" width="2.8" height="12" fill="#ffffff" />
      <rect y="4.6" width="12" height="2.8" fill="#ffffff" />
      <rect x="5.3" width="1.4" height="12" fill="#c8102e" />
      <rect y="5.3" width="12" height="1.4" fill="#c8102e" />
      <g fill="#c8102e" stroke="#ffffff" strokeWidth="0.4">
        <path d={star(18, 6, 1.5)} />
        <path d={star(14.8, 11, 1.4)} />
        <path d={star(21, 10, 1.2)} />
        <path d={star(18, 18.5, 1.7)} />
      </g>
    </>
  ),
  OM: () => (
    <>
      <rect width="24" height="24" fill="#db161b" />
      <rect x="8" width="16" height="8" fill="#ffffff" />
      <rect x="8" y="16" width="16" height="8" fill="#008000" />
      <circle cx="4.5" cy="5.5" r="1.6" fill="#ffffff" />
    </>
  ),
  PA: () => (
    <>
      <rect width="24" height="24" fill="#ffffff" />
      <rect x="12" width="12" height="12" fill="#da121a" />
      <rect y="12" width="12" height="12" fill="#072357" />
      <path d={star(6.5, 6.5, 3)} fill="#072357" />
      <path d={star(17.5, 17.5, 3)} fill="#da121a" />
    </>
  ),
  PE: () => <>{stripes(["#d91023", "#ffffff", "#d91023"], true)}</>,
  PG: () => (
    <>
      <rect width="24" height="24" fill="#1f1f1f" />
      <polygon points="0,0 24,0 24,24" fill="#ce1126" />
      <path d="M13 9C15 5 19 4 21 6C19 6 18 7 17 9C16 8 14 8 13 9Z" fill="#fcd116" />
      <g fill="#ffffff">
        <path d={star(6, 11, 1.2)} />
        <path d={star(4, 15, 1)} />
        <path d={star(8, 15, 1)} />
        <path d={star(6, 19, 1.2)} />
        <path d={star(7, 16.8, 0.6)} />
      </g>
    </>
  ),
  PH: () => (
    <>
      {stripes(["#0038a8", "#ce1126"])}
      <polygon points="0,0 20.5,12 0,24" fill="#ffffff" />
      <circle cx="7" cy="12" r="2.6" fill="#fcd116" />
      <g fill="#fcd116">
        <path d={star(4.6, 6.4, 1.3)} />
        <path d={star(4.6, 17.6, 1.3)} />
        <path d={star(15.6, 12, 1.3)} />
      </g>
    </>
  ),
  PY: () => (
    <>
      {stripes(["#d52b1e", "#ffffff", "#0038a8"])}
      <circle cx="12" cy="12" r="2.4" fill="none" stroke="#4a9e3c" strokeWidth="0.6" />
      <path d={star(12, 12, 1.2)} fill="#fcd116" />
    </>
  ),
  QA: () => (
    <>
      <rect width="24" height="24" fill="#8a1538" />
      <path
        d="M0 0H7L10 1.33L7 2.67L10 4L7 5.33L10 6.67L7 8L10 9.33L7 10.67L10 12L7 13.33L10 14.67L7 16L10 17.33L7 18.67L10 20L7 21.33L10 22.67L7 24H0Z"
        fill="#ffffff"
      />
    </>
  ),
  RS: () => (
    <>
      {stripes(["#c6363c", "#0c4076", "#ffffff"])}
      <rect x="7" y="6" width="4" height="1.6" fill="#edb92e" />
      <path d="M6.6 8H11.4V12.5A2.4 2.4 0 0 1 6.6 12.5Z" fill="#c6363c" stroke="#ffffff" strokeWidth="0.4" />
      <rect x="8.6" y="8.4" width="0.8" height="5.8" fill="#ffffff" />
      <rect x="7" y="10.4" width="4" height="0.8" fill="#ffffff" />
    </>
  ),
  RW: () => (
    <>
      <rect width="24" height="12" fill="#00a1de" />
      <rect y="12" width="24" height="6" fill="#fad201" />
      <rect y="18" width="24" height="6" fill="#20603d" />
      <circle cx="17.5" cy="6.5" r="3.3" fill="#fad201" />
      <circle cx="17.5" cy="6.5" r="2.2" fill="#00a1de" />
      <circle cx="17.5" cy="6.5" r="1.8" fill="#fad201" />
    </>
  ),
  SG: () => (
    <>
      {stripes(["#ef3340", "#ffffff"])}
      <circle cx="6.5" cy="6.5" r="3.6" fill="#ffffff" />
      <circle cx="7.9" cy="6.5" r="3.3" fill="#ef3340" />
      <g fill="#ffffff">
        <path d={star(9.6, 4.6, 0.8)} />
        <path d={star(11.4, 5.9, 0.8)} />
        <path d={star(10.7, 8, 0.8)} />
        <path d={star(8.5, 8, 0.8)} />
        <path d={star(7.8, 5.9, 0.8)} />
      </g>
    </>
  ),
  SN: () => (
    <>
      {stripes(["#00853f", "#fdef42", "#e31b23"], true)}
      <path d={star(12, 12.4, 3.6)} fill="#00853f" />
    </>
  ),
  SO: () => (
    <>
      <rect width="24" height="24" fill="#4189dd" />
      <path d={star(12, 12.6, 6.5)} fill="#ffffff" />
    </>
  ),
  TJ: () => (
    <>
      <rect width="24" height="7" fill="#cc0000" />
      <rect y="7" width="24" height="10" fill="#ffffff" />
      <rect y="17" width="24" height="7" fill="#006600" />
      <g fill="#f8c300">
        <path d="M10.2 14.2H13.8L13.4 12.4L12.6 13.2L12 11.8L11.4 13.2L10.6 12.4Z" />
        <path d={star(8.6, 11.4, 0.6)} />
        <path d={star(9.2, 9.9, 0.6)} />
        <path d={star(10.5, 9, 0.6)} />
        <path d={star(12, 8.7, 0.6)} />
        <path d={star(13.5, 9, 0.6)} />
        <path d={star(14.8, 9.9, 0.6)} />
        <path d={star(15.4, 11.4, 0.6)} />
      </g>
    </>
  ),
  TM: () => (
    <>
      <rect width="24" height="24" fill="#00843d" />
      <rect x="3.5" width="5" height="24" fill="#d22630" />
      <g fill="#f5c518">
        {[5, 9, 13, 17].map((y) => (
          <circle key={y} cx="6" cy={y} r="1" />
        ))}
      </g>
      <circle cx="12.5" cy="6.5" r="2.6" fill="#ffffff" />
      <circle cx="13.6" cy="6" r="2.3" fill="#00843d" />
      <g fill="#ffffff">
        <path d={star(15, 4.4, 0.6)} />
        <path d={star(16.6, 5.2, 0.6)} />
        <path d={star(16.4, 7, 0.6)} />
        <path d={star(14.8, 7.8, 0.6)} />
        <path d={star(14, 6.2, 0.6)} />
      </g>
    </>
  ),
  TN: () => (
    <>
      <rect width="24" height="24" fill="#e70013" />
      <circle cx="12" cy="12" r="6" fill="#ffffff" />
      <circle cx="11.4" cy="12" r="4.5" fill="#e70013" />
      <circle cx="12.6" cy="12" r="3.6" fill="#ffffff" />
      <path d={star(13.4, 12.2, 2.2)} fill="#e70013" />
    </>
  ),
  TT: () => (
    <>
      <rect width="24" height="24" fill="#da1a35" />
      <polygon points="0,0 6,0 24,18 24,24 18,24 0,6" fill="#ffffff" />
      <polygon points="0,1.5 1.5,0 4.5,0 24,19.5 24,22.5 22.5,24 19.5,24 0,4.5" fill="#1f1f1f" />
    </>
  ),
  TZ: () => (
    <>
      <rect width="24" height="24" fill="#00a3dd" />
      <polygon points="0,0 24,0 0,24" fill="#1eb53a" />
      <polygon points="0,24 0,18 18,0 24,0 24,6 6,24" fill="#fcd116" />
      <polygon points="0,24 0,21 21,0 24,0 24,3 3,24" fill="#1f1f1f" />
    </>
  ),
  UG: () => (
    <>
      {stripes(["#1f1f1f", "#fcdc04", "#d90000", "#1f1f1f", "#fcdc04", "#d90000"])}
      <circle cx="12" cy="12" r="4.4" fill="#ffffff" />
      <ellipse cx="12" cy="12.6" rx="1.6" ry="2" fill="#9ca69c" />
      <circle cx="11.4" cy="9.8" r="0.9" fill="#1f1f1f" />
      <circle cx="11.2" cy="8.9" r="0.5" fill="#d90000" />
      <rect x="11.6" y="14.4" width="0.5" height="1.8" fill="#1f1f1f" />
    </>
  ),
  UZ: () => (
    <>
      <rect width="24" height="7.7" fill="#0099b5" />
      <rect y="7.7" width="24" height="0.6" fill="#ce1126" />
      <rect y="8.3" width="24" height="7.4" fill="#ffffff" />
      <rect y="15.7" width="24" height="0.6" fill="#ce1126" />
      <rect y="16.3" width="24" height="7.7" fill="#1eb53a" />
      <circle cx="6.5" cy="4.5" r="2.4" fill="#ffffff" />
      <circle cx="7.4" cy="4.5" r="2.1" fill="#0099b5" />
      <g fill="#ffffff">
        {[
          [11, 2.6],
          [13, 2.6],
          [11, 4.5],
          [13, 4.5],
          [15, 4.5],
          [11, 6.4],
          [13, 6.4],
          [15, 6.4],
        ].map(([x, y]) => (
          <path key={`${x}-${y}`} d={star(x, y, 0.6)} />
        ))}
      </g>
    </>
  ),
  YE: () => <>{stripes(["#ce1126", "#ffffff", "#1f1f1f"])}</>,
  ZA: () => (
    <>
      <rect width="24" height="12" fill="#e03c31" />
      <rect y="12" width="24" height="12" fill="#001489" />
      <polygon points="0,0 5,0 13.5,8 24,8 24,16 13.5,16 5,24 0,24" fill="#ffffff" />
      <polygon points="0,0 2.5,0 12.5,9.6 24,9.6 24,14.4 12.5,14.4 2.5,24 0,24" fill="#007749" />
      <polygon points="0,2.5 9.5,12 0,21.5" fill="#ffb81c" />
      <polygon points="0,4.5 7.5,12 0,19.5" fill="#1f1f1f" />
    </>
  ),
  ZM: () => (
    <>
      <rect width="24" height="24" fill="#198a00" />
      <rect x="13" y="10" width="3.6" height="14" fill="#de2010" />
      <rect x="16.6" y="10" width="3.6" height="14" fill="#1f1f1f" />
      <rect x="20.2" y="10" width="3.8" height="14" fill="#ef7d00" />
      <path d="M14.5 6.5C16 5 17 5.6 18 6.6C19 5.6 20 5 21.5 6.5C20 7 19 7.6 18 8.4C17 7.6 16 7 14.5 6.5Z" fill="#ef7d00" />
    </>
  ),
} as const

export type CountryFlag = keyof typeof COUNTRY_FLAGS
