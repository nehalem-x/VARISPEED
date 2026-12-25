(() => {
  const $ = (id) => document.getElementById(id);
  const stage = $('stage');
  const errorMessage = $('errorMessage');
  const actions = $('actions');
  const retry = $('retry');
  const otherAddress = $('otherAddress');
  const copyDetails = $('copyDetails');
  const detailsToggle = $('detailsToggle');
  const details = $('details');
  const dots = window.Dots ? window.Dots.mount($('bootDots')) : null;
  if (dots) dots.set('grid');

  let redirected = false;
  let readyTimer = 0;
  let lastStage = '';
  let last = null;
  let failures = 0;
  let polling = false;

  const statusLabel = (data) => {
    if (data.ready) return 'PRONTO';
    if (data.error) return 'FALHA NA INICIALIZAÇÃO';
    const raw = String(data.stage || 'INICIALIZANDO').trim().replace(/\.+$/, '');
    return `${raw}...`;
  };

  function setStage(text) {
    if (text === lastStage) return;
    lastStage = text;
    if (window.Motion) {
      // Usa a assinatura oficial de status do VARISPEED — a mesma cadência
      // da confirmação de exportação. Fica persistente até o próximo stage.
      window.Motion.status(stage, text, {
        persist: true,
        caret: true,
        intensity: 0.92,
      });
    } else {
      stage.textContent = text;
    }
  }

  // Regravar o mesmo texto desfaz a seleção de quem está copiando.
  function setText(element, text) {
    if (element.textContent !== text) element.textContent = text;
  }

  function goToApp(url) {
    redirected = true;
    location.replace(url);
  }

  function render(data) {
    last = data;
    setStage(statusLabel(data));
    setText(details, (data.logs || []).join('\n'));
    document.body.dataset.state = data.error ? 'error' : (data.ready ? 'ready' : 'loading');
    if (dots) dots.set(data.error || data.ready ? null : 'grid');
    actions.hidden = !data.error;
    retry.hidden = false;
    otherAddress.hidden = !data.can_change_port;
    errorMessage.hidden = !data.error;
    setText(errorMessage, data.error ? (data.message || 'Não foi possível iniciar o VARISPEED.') : '');

    if (data.ready && !redirected && !readyTimer) {
      readyTimer = window.setTimeout(() => goToApp(data.app_url), 720);
    }
  }

  function renderClosed() {
    setStage('INICIALIZAÇÃO INTERROMPIDA');
    document.body.dataset.state = 'error';
    if (dots) dots.set(null);
    actions.hidden = false;
    retry.hidden = true;
    otherAddress.hidden = true;
    errorMessage.hidden = false;
    const reason = last && last.error && last.message ? `${last.message} ` : '';
    setText(errorMessage, `${reason}O inicializador fechou. Abra o VARISPEED de novo.`);
  }

  // O inicializador parou de responder. Se ele chegou a subir o servidor, o app
  // pode estar pronto; antes disso, o endereço ainda pode ser de outro programa.
  async function launcherGone() {
    if (redirected || readyTimer) return;
    if (last && !last.error && (last.ready || last.server_pid)) {
      try {
        await fetch(last.app_url, { mode: 'no-cors', cache: 'no-store' });
        goToApp(last.app_url);
        return;
      } catch (_) {
        // O app também não responde.
      }
    }
    renderClosed();
  }

  async function poll() {
    if (polling || redirected) return;
    polling = true;
    try {
      const response = await fetch('/status?screen=1', { cache: 'no-store' });
      if (!response.ok) throw new Error('status indisponível');
      const data = await response.json();
      failures = 0;
      render(data);
    } catch (_) {
      failures += 1;
      if (failures >= 5) await launcherGone();
    } finally {
      polling = false;
    }
  }

  async function restart(button, path) {
    button.disabled = true;
    try {
      await fetch(path, { method: 'POST' });
      details.hidden = true;
      detailsToggle.setAttribute('aria-expanded', 'false');
      detailsToggle.textContent = 'VER DETALHES';
      errorMessage.hidden = true;
      lastStage = '';
    } catch (_) {
      // O próximo poll mostra que o inicializador fechou.
    } finally {
      window.setTimeout(() => { button.disabled = false; }, 600);
    }
  }

  retry.addEventListener('click', () => restart(retry, '/retry'));
  otherAddress.addEventListener('click', () => restart(otherAddress, '/other-address'));

  copyDetails.addEventListener('click', async () => {
    const text = [lastStage, errorMessage.textContent, details.textContent].filter(Boolean).join('\n');
    try {
      await navigator.clipboard.writeText(text);
      copyDetails.textContent = 'COPIADO';
      window.setTimeout(() => { copyDetails.textContent = 'COPIAR DETALHES'; }, 1600);
    } catch (_) {
      // Sem permissão para copiar: deixa o texto selecionado para o Ctrl+C.
      if (details.hidden) detailsToggle.click();
      window.getSelection().selectAllChildren(details);
    }
  });

  detailsToggle.addEventListener('click', () => {
    const open = details.hidden;
    details.hidden = !open;
    detailsToggle.setAttribute('aria-expanded', String(open));
    detailsToggle.textContent = open ? 'OCULTAR DETALHES' : 'VER DETALHES';
    if (open) details.scrollTop = details.scrollHeight;
  });

  setStage('INICIALIZANDO...');
  poll();
  window.setInterval(poll, 260);
  // O navegador atrasa os timers de abas em segundo plano.
  document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });
})();
