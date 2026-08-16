'use strict';

// скример фокси: клик по кнопке «Войти через мессенджер MAX»
// на странице про vless. Один проход, последний кадр держится 1 секунду.
(() => {
  const jumpscare = document.getElementById('jumpscare');
  const sticker = document.getElementById('jumpscare-sticker');
  const trigger = document.getElementById('max-login');
  const SPRITE_URL = '/foxy-sprite.png'; // все 14 кадров в одном png
  const STATIC_FALLBACK_URL = '/foxy-last.png'; // статичный последний кадр
  const SPRITE_SIZE = '1400vw 100vh'; // 14 кадров по 100vw (растянуто)
  const PLAY_MS = 700; // 14 кадров × 50 мс; последний кадр держит forwards
  const HOLD_LAST_FRAME_MS = 1000;
  const FADE_MS = 400;
  let state = 'idle'; // idle → playing → holding → hiding → idle
  let jumpscareTimer = null;
  let spriteOk = false;

  // предзагрузка спрайта — скример появляется мгновенно, без лагов
  const spritePreload = new Image();
  spritePreload.onload = () => { spriteOk = true; };
  spritePreload.src = SPRITE_URL;

  function hideJumpscare() {
    if (state === 'idle') return;
    state = 'hiding';
    jumpscare.classList.add('hide');
    jumpscareTimer = setTimeout(() => {
      jumpscare.classList.remove('show', 'hide');
      sticker.classList.remove('play');
      state = 'idle';
    }, FADE_MS);
  }

  function showJumpscare() {
    if (state !== 'idle') return; // не перезапускаем во время показа
    state = 'playing';
    clearTimeout(jumpscareTimer);
    jumpscare.classList.add('show');
    if (spriteOk) {
      sticker.style.backgroundImage = '';
      sticker.style.backgroundSize = SPRITE_SIZE;
      // рестарт анимации всегда с первого кадра
      sticker.classList.remove('play');
      void sticker.offsetWidth;
      sticker.classList.add('play');
    } else {
      // спрайт ещё не готов — показываем статичный последний кадр
      sticker.classList.remove('play');
      sticker.style.backgroundImage = "url('" + STATIC_FALLBACK_URL + "')";
      sticker.style.backgroundSize = '100vw 100vh';
    }
    // конец прохода: кадр уже зафиксирован animation-fill-mode: forwards
    jumpscareTimer = setTimeout(() => {
      state = 'holding';
      jumpscareTimer = setTimeout(hideJumpscare, HOLD_LAST_FRAME_MS);
    }, PLAY_MS);
  }

  if (trigger) trigger.addEventListener('click', showJumpscare);
})();
