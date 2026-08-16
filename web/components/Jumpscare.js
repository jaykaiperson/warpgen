'use client';

import { useEffect, useRef } from 'react';

export default function Jumpscare({ token }) {
  const root = useRef(null);
  const sticker = useRef(null);
  const ready = useRef(false);
  const busy = useRef(false);

  useEffect(() => {
    const img = new Image();
    img.onload = () => { ready.current = true; };
    img.src = '/foxy-sprite.png';
  }, []);

  useEffect(() => {
    if (!token || busy.current) return;
    const el = root.current;
    const st = sticker.current;
    if (!el || !st) return;
    busy.current = true;
    el.classList.add('show');
    el.classList.remove('hide');
    if (ready.current) {
      st.style.backgroundImage = '';
      st.classList.remove('play');
      void st.offsetWidth;
      st.classList.add('play');
    } else {
      st.classList.remove('play');
      st.style.backgroundImage = "url('/foxy-last.png')";
      st.style.backgroundSize = '100% 100%';
    }
    const t1 = setTimeout(() => {
      el.classList.add('hide');
      const t2 = setTimeout(() => {
        el.classList.remove('show', 'hide');
        st.classList.remove('play');
        busy.current = false;
      }, 400);
      return () => clearTimeout(t2);
    }, 1700);
    return () => clearTimeout(t1);
  }, [token]);

  return (
    <div id="jumpscare" ref={root} aria-hidden="true">
      <div id="jumpscare-sticker" ref={sticker} />
    </div>
  );
}
