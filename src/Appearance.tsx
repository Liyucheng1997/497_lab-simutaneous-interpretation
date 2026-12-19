export function Headset() {
  const bars = [3,6,9,5,12,23,11,7,17,37,57,33,12,24,16,6,11];
  return <svg className="headset" viewBox="0 0 330 170" aria-hidden="true">
    <defs>
      <linearGradient id="band" x2="0.35" y2="1">
        <stop stopColor="#78ede0"/><stop offset=".5" stopColor="#1cbdaa"/><stop offset="1" stopColor="#058c88"/>
      </linearGradient>
      <linearGradient id="pad" x2="1" y2=".3">
        <stop stopColor="#008586"/><stop offset=".5" stopColor="#056668"/><stop offset="1" stopColor="#193f49"/>
      </linearGradient>
      <radialGradient id="aura">
        <stop stopColor="#1ad3b7" stopOpacity=".24"/><stop offset="1" stopColor="#29dabf" stopOpacity="0"/>
      </radialGradient>
    </defs>
    <ellipse cx="165" cy="85" rx="150" ry="84" fill="url(#aura)"/>
    {[1,-1].map(sign => <g key={sign} transform={sign === 1 ? '' : 'translate(330 0) scale(-1 1)'}>
      {bars.map((h,i) => <rect key={i} x={i*5.2} y={91-h/2} width="3" height={h} rx="1.5" fill="#11bba7" opacity={0.15+i*.045}/>)}
    </g>)}
    <g transform="rotate(-11 165 85)">
      <path d="M108 103 V81 a57 57 0 0 1 114 0 v22" stroke="#075858" strokeWidth="14" fill="none"/>
      <path d="M108 98 V76 a57 57 0 0 1 114 0 v22" stroke="url(#band)" strokeWidth="14" fill="none"/>
      <path d="M111 59 A57 57 0 0 1 219 59" stroke="#bdfff6" strokeWidth="2" fill="none"/>
      {[1,-1].map(sign => <g key={sign} transform={sign === 1 ? '' : 'translate(330 0) scale(-1 1)'}>
        <g transform="rotate(-14 118 110)">
          <rect x="98" y="83" width="36" height="58" rx="18" fill="url(#band)"/>
          <rect x="116" y="77" width="26" height="71" rx="13" fill="url(#pad)"/>
          <rect x="132" y="83" width="11" height="58" rx="6" fill="#173f46"/>
          <path d="M103 101 Q104 93 111 91" stroke="#a1fff6" strokeWidth="3" strokeLinecap="round" fill="none"/>
        </g>
      </g>)}
    </g>
  </svg>;
}
