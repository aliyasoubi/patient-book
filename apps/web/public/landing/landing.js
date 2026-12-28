/* The landing page’s chart, scroll story and navigation. */
(() => {
  'use strict';

  const root = document.documentElement;
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const $ = (selector, scope = document) => scope.querySelector(selector);
  const $$ = (selector, scope = document) => [...scope.querySelectorAll(selector)];

  root.classList.add('js');

  const countFormat = new Intl.NumberFormat('fa-IR');

  // The lab form's chart, as a picture that plays once: the teeth draw on, then
  // three crowns are marked. The drawings are the app's own file, in mm
  // (tooth-shapes.ts, served here by angular.json), so there is no copy to update.
  const DEMO = [14, 15, 16];

  const mouth = $('[data-mouth]');
  const count = $('[data-hero-count]');
  const teeth = new Map(); // FDI number → its element
  const svgNS = 'http://www.w3.org/2000/svg';

  function element(cls, text = '') {
    const el = document.createElement('div');
    el.className = cls;
    el.textContent = text;
    return el;
  }

  function drawTooth(shape, boxHeight, mirrored) {
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${shape.width} ${boxHeight}`);
    svg.setAttribute('class', 'tooth__shape');
    const group = document.createElementNS(svgNS, 'g');
    // Drawn for the patient's right; their left is its mirror image.
    if (mirrored) group.setAttribute('transform', `matrix(-1 0 0 1 ${shape.width} 0)`);
    for (const part of ['root', 'pulp', 'crown', 'shade', 'edge', 'detail']) {
      if (!shape[part]) continue;
      const path = document.createElementNS(svgNS, 'path');
      path.setAttribute('class', part);
      path.setAttribute('d', shape[part]);
      if (part === 'crown' || part === 'root') path.setAttribute('pathLength', '1');
      group.append(path);
    }
    svg.append(group);
    return svg;
  }

  function buildTooth(drawings, quadrant, position, order) {
    const shape = (quadrant >= 3 ? drawings.lower : drawings.upper)[position];
    const side = quadrant === 1 || quadrant === 3 ? -1 : 1;
    const tooth = element('tooth');
    tooth.style.setProperty('--w', String(shape.width));
    tooth.style.setProperty('--lift', String(Math.round((position - 1) ** 2 * 0.7)));
    tooth.style.setProperty('--tilt', `${side * (position - 1) * 1.7}deg`);
    tooth.style.setProperty('--i', String(order));
    tooth.append(
      drawTooth(shape, drawings.boxHeight, quadrant === 2 || quadrant === 3),
      element('tooth__num', countFormat.format(position)),
      element('tooth__badge'),
    );
    teeth.set(quadrant * 10 + position, tooth);
    return tooth;
  }

  // Upper over lower, the patient's right on the viewer's left: 7…1 | 1…7.
  function buildJaw(drawings, lower) {
    const jaw = element(lower ? 'jaw jaw--lower' : 'jaw');
    const row = element('jaw__row');
    (lower ? [4, 3] : [1, 2]).forEach((quadrant, half) => {
      const el = element('half');
      const positions = half ? [1, 2, 3, 4, 5, 6, 7] : [7, 6, 5, 4, 3, 2, 1];
      positions.forEach((position, i) =>
        el.append(buildTooth(drawings, quadrant, position, (lower ? 14 : 0) + half * 7 + i)),
      );
      row.append(el);
    });
    jaw.append(element('jaw__label', lower ? 'فک پایین' : 'فک بالا'), row);
    return jaw;
  }

  function mark(fdi, n) {
    const tooth = teeth.get(fdi);
    tooth.classList.add('is-on');
    const dot = element('tooth__dot');
    dot.append($('[data-hero-tool] svg').cloneNode(true));
    $('.tooth__badge', tooth).append(dot);
    count.textContent = `${countFormat.format(n)} دندان انتخاب شده`;
  }

  async function playChart() {
    const drawings = await (await fetch('/landing/tooth-drawings.json')).json();
    mouth.append(buildJaw(drawings, false), buildJaw(drawings, true));
    if (reduceMotion) {
      mouth.classList.add('is-drawn');
      DEMO.forEach((fdi, k) => mark(fdi, k + 1));
      return;
    }
    requestAnimationFrame(() => requestAnimationFrame(() => mouth.classList.add('is-drawn')));
    setTimeout(() => mouth.classList.add('is-drawn'), 160);
    DEMO.forEach((fdi, k) => setTimeout(() => mark(fdi, k + 1), 1900 + k * 380));
  }

  // Without its drawings the page still stands; only the picture is missing.
  if (mouth) playChart().catch(() => {});

  // Reveal, header and scroll story.

  const revealables = $$('[data-reveal]');
  if ('IntersectionObserver' in window && !reduceMotion) {
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          entry.target.classList.add('is-visible');
          observer.unobserve(entry.target);
        }
      },
      { rootMargin: '0px 0px -10% 0px', threshold: 0.1 },
    );
    revealables.forEach((el) => observer.observe(el));
  } else {
    revealables.forEach((el) => el.classList.add('is-visible'));
  }

  const nav = $('[data-nav]');
  const onScroll = () => nav.classList.toggle('is-stuck', scrollY > 8);
  addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  // The story: whichever step crosses the middle of the screen lights its screen.
  const steps = $$('[data-step]');
  const screens = $$('[data-screen]');
  let current = 0;
  function show(index) {
    if (index === current) return;
    current = index;
    steps.forEach((s, i) => s.classList.toggle('is-active', i === index));
    screens.forEach((s, i) => {
      s.classList.toggle('is-active', i === index);
      s.classList.toggle('is-past', i < index);
    });
    if (index === 2) typeSearch();
  }
  if ('IntersectionObserver' in window) {
    const storyObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) show(Number(entry.target.dataset.step));
        }
      },
      { rootMargin: '-45% 0px -50% 0px' },
    );
    steps.forEach((s) => storyObserver.observe(s));
  }

  // The number typed into the search, one key at a time.
  const typed = $('[data-typed]');
  let typing;
  function typeSearch() {
    if (!typed || reduceMotion) return;
    clearInterval(typing);
    const full = '۰۹۱۲';
    let n = 0;
    typed.textContent = '';
    typing = setInterval(() => {
      n += 1;
      typed.textContent = full.slice(0, n);
      if (n >= full.length) clearInterval(typing);
    }, 140);
  }

  // The current section's link, underlined.
  const sectionLinks = $$('.nav__links a');
  if ('IntersectionObserver' in window) {
    const sectionObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          sectionLinks.forEach((a) =>
            a.classList.toggle('is-current', a.getAttribute('href') === `#${entry.target.id}`),
          );
        }
      },
      { rootMargin: '-40% 0px -55% 0px' },
    );
    sectionLinks.forEach((link) => {
      const section = document.getElementById(link.hash.slice(1));
      if (section) sectionObserver.observe(section);
    });
  }

  // Two frames so the hidden state paints first; a timer as well, for a tab
  // that is not drawing frames yet.
  const ready = () => root.classList.add('is-ready');
  requestAnimationFrame(() => requestAnimationFrame(ready));
  setTimeout(ready, 120);
})();
