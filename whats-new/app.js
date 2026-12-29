(() => {
  'use strict';

  const body = document.body;
  const INTRO_DURATION = 4050;
  const finishButton = document.getElementById('finish-btn');
  const introVideo = document.getElementById('intro-video');
  const toast = document.getElementById('toast');
  const navLinks = Array.from(document.querySelectorAll('[data-nav]'));
  const trackedSections = ['preview', 'whats-new', 'tips']
      .map((id) => document.getElementById(id))
      .filter(Boolean);

  let introTimer = 0;
  let toastTimer = 0;
  let isCompleted = false;

  function finishIntro() {
    if (introTimer) {
      window.clearTimeout(introTimer);
      introTimer = 0;
    }
    body.classList.remove('intro-playing');
    body.classList.add('is-ready');
    document.documentElement.classList.remove('intro-lock');
    updateScrollState();
  }

  function showToast(message) {
    if (!toast) {
      return;
    }
    if (toastTimer) {
      window.clearTimeout(toastTimer);
    }
    toast.textContent = message;
    toast.classList.add('show');
    toastTimer = window.setTimeout(() => {
      toast.classList.remove('show');
      toastTimer = 0;
    }, 2800);
  }

  function updateFinishButton() {
    if (!finishButton) {
      return;
    }
    if (isCompleted) {
      finishButton.disabled = true;
      return;
    }
    const rect = finishButton.getBoundingClientRect();
    const buttonFullyVisible =
        rect.width > 0 && rect.height > 0 &&
        rect.top >= 0 && rect.bottom <= window.innerHeight;
    const atPageBottom =
        window.innerHeight + window.scrollY >=
        document.documentElement.scrollHeight - 2;
    finishButton.disabled = !(buttonFullyVisible && atPageBottom);
  }

  function updateScrollState() {
    const marker = window.scrollY + Math.min(window.innerHeight * 0.32, 220);
    let activeId = '';
    for (const section of trackedSections) {
      if (section.offsetTop <= marker) {
        activeId = section.id;
      }
    }
    for (const link of navLinks) {
      link.classList.toggle('active', link.dataset.nav === activeId);
    }
    body.classList.toggle('scrolled', window.scrollY > 12);
    updateFinishButton();
  }

  let scrollFrame = 0;
  window.addEventListener('scroll', () => {
    if (scrollFrame) {
      return;
    }
    scrollFrame = window.requestAnimationFrame(() => {
      scrollFrame = 0;
      updateScrollState();
    });
  }, {passive: true});
  window.addEventListener('resize', updateScrollState);

  finishButton?.addEventListener('click', () => {
    if (isCompleted || finishButton.disabled) {
      return;
    }
    isCompleted = true;
    finishButton.disabled = true;
    window.dispatchEvent(new CustomEvent('stealth-whats-new-done'));
    if (window.stealthWhatsNew &&
        typeof window.stealthWhatsNew.finish === 'function') {
      window.stealthWhatsNew.finish();
      return;
    }
    showToast('好啦，可以继续浏览了。');
  });

  // The page asks Chrome to confirm before leaving. A web page cannot block
  // the browser's own tab-close shortcut, so the final Chromium integration
  // must also keep the tab open until 'stealth-whats-new-done' is dispatched.
  window.addEventListener('beforeunload', (event) => {
    if (isCompleted) {
      return;
    }
    event.preventDefault();
    event.returnValue = '';
  });

  updateScrollState();
  introTimer = window.setTimeout(finishIntro, INTRO_DURATION);

  if (introVideo && 'IntersectionObserver' in window) {
    const videoObserver = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          introVideo.play().catch(() => {});
        } else {
          introVideo.pause();
        }
      }
    }, {threshold: 0.25});
    videoObserver.observe(introVideo);
  }
})();
