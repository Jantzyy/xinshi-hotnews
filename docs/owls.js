/*
 * owls.js —— 哈利波特风格的送信猫头鹰动画
 *
 * 多个品种的猫头鹰在天空中飞来飞去，翅膀会扇动，飞行轨迹带有轻微起伏。
 * 用一个 #owlSky 容器承载，pointer-events:none，不影响页面交互。
 * 尊重 prefers-reduced-motion：用户要求减少动画时只放静态的几只。
 */

(function () {
  const sky = document.getElementById("owlSky");
  if (!sky) return;

  /* ---------- 猫头鹰品种：每种一组配色与特征 ---------- */
  const SPECIES = [
    { name: "雪鸮",   body: "#f4f6f8", wing: "#dfe4ea", face: "#ffffff", eye: "#f5b301", mark: "#b9c0c8", ear: false },
    { name: "仓鸮",   body: "#e8d9b5", wing: "#c9b184", face: "#fbf4e2", eye: "#2b2b2b", mark: "#a89268", ear: false },
    { name: "雕鸮",   body: "#8a6f52", wing: "#6b543e", face: "#b9a082", eye: "#f5b301", mark: "#57432f", ear: true  },
    { name: "长耳鸮", body: "#b08d63", wing: "#8c6d47", face: "#d8c3a0", eye: "#e8851a", mark: "#6b5236", ear: true  },
    { name: "灰林鸮", body: "#9aa0a6", wing: "#767c82", face: "#c3c8cd", eye: "#e8851a", mark: "#5f6469", ear: false },
    { name: "横斑鸮", body: "#cbb792", wing: "#a89169", face: "#e6d9bd", eye: "#2b2b2b", mark: "#8c7752", ear: true  },
  ];

  /* 生成一只猫头鹰的 SVG（身体 + 可扇动的双翼 + 眼睛 + 耳朵簇） */
  function owlSVG(s, id) {
    const ear = s.ear
      ? '<path d="M30 26 L24 10 L40 22 Z" fill="' + s.wing + '"/><path d="M70 26 L76 10 L60 22 Z" fill="' + s.wing + '"/>'
      : "";
    /* 胸前的斑纹 */
    let marks = "";
    for (let i = 0; i < 5; i++) {
      const x = 38 + (i % 2) * 12;
      const y = 58 + i * 6;
      marks += '<path d="M' + x + ' ' + y + ' q4 4 8 0" stroke="' + s.mark + '" stroke-width="1.4" fill="none" opacity=".7"/>';
    }
    return (
      '<svg class="owl" viewBox="0 0 100 96" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
        '<g class="wing-group">' +
          '<path class="wing wing-l" d="M34 50 Q6 34 4 60 Q18 70 36 64 Z" fill="' + s.wing + '"/>' +
          '<path class="wing wing-r" d="M66 50 Q94 34 96 60 Q82 70 64 64 Z" fill="' + s.wing + '"/>' +
        "</g>" +
        "<ellipse cx=\"50\" cy=\"58\" rx=\"20\" ry=\"27\" fill=\"" + s.body + "\"/>" +
        ear +
        '<path d="M50 34 Q34 34 32 52 Q42 60 50 52 Q58 60 68 52 Q66 34 50 34 Z" fill="' + s.face + '"/>' +
        marks +
        '<circle cx="41" cy="47" r="5.4" fill="#fff"/><circle cx="59" cy="47" r="5.4" fill="#fff"/>' +
        '<circle cx="41" cy="47" r="3.1" fill="' + s.eye + '"/><circle cx="59" cy="47" r="3.1" fill="' + s.eye + '"/>' +
        '<circle cx="41" cy="47" r="1.3" fill="#111"/><circle cx="59" cy="47" r="1.3" fill="#111"/>' +
        '<path d="M50 52 l-3 5 h6 Z" fill="#d98a2b"/>' +
        '<path d="M44 84 l3 6 3-6 M53 84 l3 6 3-6" stroke="#d98a2b" stroke-width="2" fill="none"/>' +
        /* 偶尔叼着一封信 */
        (id % 4 === 0 ? '<rect x="42" y="62" width="16" height="11" rx="1.5" fill="#fdfdfb" stroke="#c9c2b2" stroke-width=".8"/><path d="M42 63 l8 6 8-6" stroke="#c9c2b2" stroke-width=".8" fill="none"/>' : "") +
      "</svg>"
    );
  }

  const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* ---------- 生成一群猫头鹰 ---------- */
  const COUNT = reduce ? 4 : 11;
  for (let i = 0; i < COUNT; i++) {
    const s = SPECIES[i % SPECIES.length];
    const wrap = document.createElement("div");
    wrap.className = "owl-fly" + (i % 2 === 1 ? " owl-reverse" : "");
    wrap.innerHTML = owlSVG(s, i);

    /* 随机化：尺寸、高度、飞行时长、起始延迟 */
    const size = 46 + Math.random() * 46;             // 46~92 px
    const top = 6 + Math.random() * 74;               // 顶部 6%~80%
    const dur = 16 + Math.random() * 18;              // 16~34 秒飞过
    const delay = -Math.random() * dur;               // 负延迟：一上来就分散在途中
    const bobDur = 2.6 + Math.random() * 2.2;         // 上下起伏周期
    const flapDur = 0.32 + Math.random() * 0.22;      // 扇翅周期

    wrap.style.cssText =
      "top:" + top + "%;" +
      "width:" + size + "px;" +
      "animation-duration:" + dur + "s;" +
      "animation-delay:" + delay + "s;";
    const owl = wrap.querySelector(".owl");
    owl.style.setProperty("--bob", bobDur + "s");
    owl.style.setProperty("--flap", flapDur + "s");
    owl.style.opacity = (0.5 + Math.random() * 0.35).toFixed(2);
    sky.appendChild(wrap);
  }

  /* ---------- 背景星光（哈利波特夜空感，很淡） ---------- */
  if (!reduce) {
    for (let i = 0; i < 26; i++) {
      const star = document.createElement("span");
      star.className = "owl-star";
      star.style.left = (Math.random() * 100).toFixed(1) + "%";
      star.style.top = (Math.random() * 100).toFixed(1) + "%";
      star.style.animationDelay = (-Math.random() * 6).toFixed(1) + "s";
      star.style.setProperty("--size", (2 + Math.random() * 2.5).toFixed(1) + "px");
      sky.appendChild(star);
    }
  }
})();
