/**
 * Dialog konfirmasi in-app (pengganti window.confirm / confirm native yang rawan
 * diblokir pada sebagian WebView / in-app browser).
 * Seluruh teks dirender via textContent agar aman dari XSS.
 */
const STYLE_ID = 'dti-confirm-dialog-style';

let activeCleanup = null;

function ensureConfirmStyles() {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .dti-confirm-backdrop {
      position: fixed;
      inset: 0;
      z-index: 9999;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 16px;
      background: rgba(5, 7, 11, 0.72);
      backdrop-filter: blur(4px);
      -webkit-backdrop-filter: blur(4px);
      animation: dtiConfirmFadeIn 140ms ease-out;
    }
    .dti-confirm-panel {
      width: min(100%, 420px);
      background: var(--bg-card, #181c24);
      color: var(--text-main, #eceff4);
      border: 1px solid var(--border, #262c38);
      border-radius: var(--radius-lg, 14px);
      box-shadow: var(--shadow, 0 20px 45px rgba(0, 0, 0, 0.55));
      padding: 20px;
      font-family: inherit;
    }
    .dti-confirm-title {
      margin: 0 0 10px;
      font-size: 16px;
      font-weight: 700;
      line-height: 1.35;
      color: var(--text-main, #eceff4);
    }
    .dti-confirm-title.is-danger {
      color: var(--danger, #f04444);
    }
    .dti-confirm-message {
      margin: 0 0 18px;
      font-size: 13.5px;
      line-height: 1.55;
      color: var(--text-muted, #8a93a2);
      white-space: pre-line;
      word-break: break-word;
    }
    .dti-confirm-actions {
      display: flex;
      justify-content: flex-end;
      gap: 10px;
      flex-wrap: wrap;
    }
    .dti-confirm-btn {
      appearance: none;
      border-radius: var(--radius-md, 10px);
      border: 1px solid var(--border, #262c38);
      padding: 9px 16px;
      font-size: 13px;
      font-weight: 600;
      font-family: inherit;
      cursor: pointer;
      transition: background 140ms ease, border-color 140ms ease, opacity 140ms ease;
    }
    .dti-confirm-btn:focus-visible {
      outline: 2px solid var(--primary, #00ab6b);
      outline-offset: 2px;
    }
    .dti-confirm-btn--cancel {
      background: transparent;
      color: var(--text-main, #eceff4);
    }
    .dti-confirm-btn--cancel:hover {
      background: var(--bg-hover, #212631);
    }
    .dti-confirm-btn--confirm {
      background: var(--primary-btn, #008754);
      border-color: transparent;
      color: #ffffff;
    }
    .dti-confirm-btn--confirm:hover {
      background: var(--primary-btn-hover, #007346);
    }
    .dti-confirm-btn--danger {
      background: var(--danger, #f04444);
      border-color: transparent;
      color: #ffffff;
    }
    .dti-confirm-btn--danger:hover {
      filter: brightness(0.92);
    }
    @keyframes dtiConfirmFadeIn {
      from { opacity: 0; }
      to { opacity: 1; }
    }
  `;
  document.head.appendChild(style);
}

export function isConfirmDialogOpen() {
  return typeof activeCleanup === 'function';
}

export function showConfirmDialog(options) {
  const opts = typeof options === 'string' ? { message: options } : (options || {});
  const {
    title = 'Konfirmasi',
    message = '',
    confirmText = 'Lanjutkan',
    cancelText = 'Batal',
    danger = false
  } = opts;

  if (typeof document === 'undefined' || !document.body) {
    return Promise.resolve(false);
  }

  if (activeCleanup) {
    activeCleanup(false);
  }

  ensureConfirmStyles();

  const prevActive = document.activeElement instanceof HTMLElement ? document.activeElement : null;

  return new Promise((resolve) => {
    let settled = false;

    const backdrop = document.createElement('div');
    backdrop.className = 'dti-confirm-backdrop';
    backdrop.setAttribute('role', 'presentation');

    const panel = document.createElement('div');
    panel.className = 'dti-confirm-panel';
    panel.setAttribute('role', 'alertdialog');
    panel.setAttribute('aria-modal', 'true');

    const titleId = `dti-confirm-title-${Date.now()}`;
    const msgId = `dti-confirm-msg-${Date.now()}`;

    const titleEl = document.createElement('h3');
    titleEl.id = titleId;
    titleEl.className = `dti-confirm-title${danger ? ' is-danger' : ''}`;
    titleEl.textContent = title;

    const msgEl = document.createElement('p');
    msgEl.id = msgId;
    msgEl.className = 'dti-confirm-message';
    msgEl.textContent = message;

    panel.setAttribute('aria-labelledby', titleId);
    panel.setAttribute('aria-describedby', msgId);

    const actions = document.createElement('div');
    actions.className = 'dti-confirm-actions';

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'dti-confirm-btn dti-confirm-btn--cancel';
    cancelBtn.textContent = cancelText;

    const confirmBtn = document.createElement('button');
    confirmBtn.type = 'button';
    confirmBtn.className = `dti-confirm-btn ${danger ? 'dti-confirm-btn--danger' : 'dti-confirm-btn--confirm'}`;
    confirmBtn.textContent = confirmText;

    actions.append(cancelBtn, confirmBtn);
    panel.append(titleEl, msgEl, actions);
    backdrop.appendChild(panel);

    const close = (result) => {
      if (settled) return;
      settled = true;
      window.removeEventListener('keydown', onKeyDown, true);
      backdrop.remove();
      if (activeCleanup === close) activeCleanup = null;
      if (prevActive && typeof prevActive.focus === 'function' && prevActive.isConnected) {
        try { prevActive.focus(); } catch {}
      }
      resolve(Boolean(result));
    };

    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        close(false);
        return;
      }
      if (event.key === 'Tab') {
        if (document.activeElement === cancelBtn && event.shiftKey) {
          event.preventDefault();
          confirmBtn.focus();
        } else if (document.activeElement === confirmBtn && !event.shiftKey) {
          event.preventDefault();
          cancelBtn.focus();
        } else if (document.activeElement !== cancelBtn && document.activeElement !== confirmBtn) {
          event.preventDefault();
          (danger ? cancelBtn : confirmBtn).focus();
        }
      }
    };

    cancelBtn.addEventListener('click', () => close(false));
    confirmBtn.addEventListener('click', () => close(true));
    backdrop.addEventListener('click', (event) => {
      if (event.target === backdrop) close(false);
    });

    activeCleanup = close;
    window.addEventListener('keydown', onKeyDown, true);
    document.body.appendChild(backdrop);

    // Fokus ke tombol Batal untuk aksi destruktif agar tidak terpicu tak sengaja
    (danger ? cancelBtn : confirmBtn).focus();
  });
}
