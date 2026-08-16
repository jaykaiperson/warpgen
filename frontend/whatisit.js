'use strict';

// переключение «просто / технически» на странице «что это»
(() => {
  const viewBtns = Array.from(document.querySelectorAll('[data-view]'));
  const views = {
    simple: document.getElementById('view-simple'),
    tech: document.getElementById('view-tech'),
  };

  viewBtns.forEach((b) => b.addEventListener('click', () => {
    viewBtns.forEach((x) => x.classList.toggle('active', x === b));
    for (const [name, el] of Object.entries(views)) {
      el.hidden = name !== b.dataset.view;
    }
  }));
})();
