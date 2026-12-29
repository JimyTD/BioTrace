import { useId } from "react";

const veins = [
  "M4 2Q18 -40 77 -52Q55 -43 27 -10Z",
  "M8 1Q32 -4 55 -20L78 -50Q66 -12 57 -9Q34 2 8 1Z",
  "M17 -2Q32 -14 45 -27L65 -40L55 -20",
  "M24 -8L28 -21L44 -34L54 -35",
  "M27 -18L39 -34L67 -48",
  "M10 4Q31 3 52 -4Q79 -5 74 6Q68 12 55 9Q36 6 10 4Z",
  "M7 6Q41 7 56 14Q68 20 58 23Q49 23 7 6Z",
  "M6 6Q36 20 49 26Q61 35 48 35Q34 29 6 6Z",
  "M6 7Q32 33 42 38Q49 48 37 47Q17 25 6 7Z",
  "M6 9Q20 33 32 49Q35 58 25 53Q17 46 6 9Z",
  "M5 11L20 51Q20 59 13 54Q7 44 5 11Z",
];

function Wing() {
  return (
    <g stroke="currentColor" strokeLinejoin="round" fill="none">
      <path strokeWidth="1.6" fill="currentColor" fillOpacity=".1" d="M3 0C12 -33 46 -52 89 -59Q94 -59 91 -50C86 -30 84 -7 73 0C81 6 74 14 68 15Q72 26 60 28Q64 37 52 41Q53 51 39 52Q35 62 23 58Q14 66 9 55Q4 42 3 0Z"/>
      <path d="M4 3Q69 -2 80 -23M5 1Q13 -23 49 -44Q68 -53 88 -56M6 8Q9 47 15 54M58 -11L73 -7M70 -26L82 -23M74 -36L86 -34"/>
      {veins.map(vein => <path key={vein} d={vein} strokeWidth=".8"/>)}
      <g fill="currentColor" stroke="none">
        <path d="M3 2Q6 -8 20 -23L9 -5L27 -15L10 0L38 -4L7 4L26 19L8 9L18 35Z"/>
        {[[86,-50],[83,-43],[81,-37],[78,-31],[76,-24],[73,-18],[68,-12],[62,-8],[70,5],[62,16],[54,28],[45,39],[35,49],[24,54]].map(([left,top],index) =>
          <ellipse key={index} cx={left} cy={top} rx={index < 7 ? 1.55 : 2.5} ry={index < 7 ? 2.35 : 1.6} transform={`rotate(22 ${left} ${top})`} />
        )}
      </g>
      <circle cx="48" cy="-20" r="5"/>
      <circle cx="48" cy="-20" r="2" fill="currentColor"/>
    </g>
  );
}

export function Engraving() {
  return (
    <svg className="engraving" viewBox="-150 -150 300 300" fill="none" aria-hidden="true">
      <g className="orbit" stroke="currentColor">
        <circle r="114" strokeWidth=".6" strokeDasharray="2 5.46"/>
        <circle r="106" strokeWidth=".55"/>
        <circle r="84" strokeWidth=".5" strokeDasharray="1 3"/>
        {Array.from({ length: 48 }, (_,index) => (
          <path key={index} transform={`rotate(${index * 7.5})`} d={index%6 ? "M0 103V99" : "M0 108V93"} strokeWidth={index%6 ? ".6" : "1.2"}/>
        ))}
        {[0,90,180,270].map(angle => (
          <path key={angle} transform={`rotate(${angle})`} fill="currentColor" d="M0 -124Q0 -107 8 -106Q0 -106 0 -88Q0 -106 -8 -106Q0 -107 0 -124Z"/>
        ))}
        <path d="M0 -61V-83M0 47V83" strokeWidth=".6"/>
        <path d="M0 -65L3 -58L0 -51L-3 -58Z M0 60L3 67L0 74L-3 67Z" fill="currentColor"/>
      </g>
      <g className="wings">
        <g className="right-wing"><Wing /></g>
        <g transform="scale(-1 1)"><g className="left-wing"><Wing /></g></g>
        <path stroke="currentColor" d="M0 -9Q5 -25 18 -30M0 -9Q-5 -25 -18 -30"/>
        <path fill="currentColor" d="M0 -14C7 -14 4 33 0 42C-4 33 -7 -14 0 -14"/>
        <circle cy="-12" r="3" fill="currentColor"/>
      </g>
    </svg>
  );
}

export function LeafShadow() {
  const id = useId();
  return (
    <svg className="shadow-cast" viewBox="0 0 490 520" aria-hidden="true" focusable="false">
      <defs>
        <path id={`leaf-${id}`} d="M0 0Q-36 -28 -12 -111Q24 -62 0 0Z"/>
        <g id={`twig-${id}`}>
          <path d="M-3 0Q15 -94 0 -218Q23 -74 3 0Z"/>
          <use href={`#leaf-${id}`} transform="translate(4 -46) rotate(-53) scale(1.05 1.24)"/>
          <use href={`#leaf-${id}`} transform="translate(8 -54) rotate(72) scale(.84 1.14)"/>
          <use href={`#leaf-${id}`} transform="translate(8 -104) rotate(-29)"/>
          <use href={`#leaf-${id}`} transform="translate(8 -118) rotate(54) scale(1 .95)"/>
          <use href={`#leaf-${id}`} transform="translate(5 -155) rotate(-45) scale(.64 .86)"/>
          <use href={`#leaf-${id}`} transform="translate(4 -183) rotate(30) scale(.68 .9)"/>
          <use href={`#leaf-${id}`} transform="translate(0 -207) rotate(4) scale(.69 .83)"/>
        </g>
      </defs>
      <use href={`#twig-${id}`} transform="translate(-45 18) rotate(126) scale(1.44)"/>
      <use href={`#twig-${id}`} transform="translate(58 -50) rotate(173) scale(1.57)"/>
      <use href={`#twig-${id}`} transform="translate(146 -19) rotate(111) scale(1.13)"/>
      <use href={`#twig-${id}`} transform="translate(-42 253) rotate(134) scale(1.02)"/>
    </svg>
  );
}
