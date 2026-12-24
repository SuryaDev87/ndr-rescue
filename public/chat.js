(() => {
  'use strict';

  const $ = id => document.getElementById(id);
  const state = { conversationId: null, awb: '', busy: false };

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function clear(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function clock(iso) {
    const d = iso ? new Date(iso) : new Date();
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
  }

  function scrollToEnd() {
    const box = $('messages');
    box.scrollTop = box.scrollHeight;
  }

  function addBubble(from, text, at) {
    const row = el('div', 'msg ' + (from === 'customer' ? 'out' : from === 'system' ? 'system' : 'in'));
    if (from === 'system') {
      row.appendChild(el('div', 'note', text));
    } else {
      const bubble = el('div', 'bubble');
      bubble.appendChild(el('div', 'text', text));
      bubble.appendChild(el('span', 'time', clock(at)));
      row.appendChild(bubble);
    }
    $('messages').appendChild(row);
    scrollToEnd();
  }

  function setBusy(busy) {
    state.busy = busy;
    $('send-btn').disabled = busy;
    $('typing').classList.toggle('hidden', !busy);
  }

  function showError(message) {
    $('start-error').textContent = message || '';
  }

  async function postJson(url, body) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    let data = {};
    try { data = await res.json(); } catch {}
    if (!res.ok) throw new Error(data.error || 'Request failed');
    return data;
  }

  function openChat(data) {
    state.conversationId = data.conversation_id;
    state.awb = data.awb;
    $('chat-sub').textContent = 'AWB ' + data.awb;
    $('new-chat-btn').classList.remove('hidden');
    $('start-view').classList.add('hidden');
    $('chat-view').classList.remove('hidden');
    clear($('messages'));
    for (const m of data.messages || []) addBubble(m.from, m.text, m.at);
    $('msg-input').focus();
  }

  $('start-form').addEventListener('submit', async e => {
    e.preventDefault();
    const awb = $('awb-input').value.trim();
    if (!awb) return;
    showError('');
    const btn = e.submitter || $('start-form').querySelector('button');
    btn.disabled = true;
    try {
      const data = await postJson('/api/chat/start', { awb });
      openChat(data);
    } catch (err) {
      showError(err.message || 'Could not start chat. Check the AWB and try again.');
    } finally {
      btn.disabled = false;
    }
  });

  $('send-form').addEventListener('submit', async e => {
    e.preventDefault();
    const input = $('msg-input');
    const text = input.value.trim();
    if (!text || state.busy || !state.conversationId) return;
    addBubble('customer', text, new Date().toISOString());
    input.value = '';
    setBusy(true);
    try {
      const data = await postJson(`/api/chat/conversations/${state.conversationId}/messages`, { text });
      const replies = data.messages || [];
      for (const m of replies) addBubble('agent', m.text, m.at);
      if (data.status === 'closed') {
        addBubble('system', 'This chat is closed.', '');
        input.disabled = true;
        $('send-btn').disabled = true;
      } else if (!replies.length) {
        addBubble('system', 'An agent will reply here shortly.', '');
      }
    } catch (err) {
      addBubble('system', 'Message not sent. Please try again.', '');
      input.value = text;
    } finally {
      setBusy(false);
      if (input.disabled) $('send-btn').disabled = true;
      else input.focus();
    }
  });

  $('new-chat-btn').addEventListener('click', () => {
    state.conversationId = null;
    state.awb = '';
    $('chat-sub').textContent = 'Delivery help chat';
    $('new-chat-btn').classList.add('hidden');
    $('chat-view').classList.add('hidden');
    $('start-view').classList.remove('hidden');
    $('awb-input').value = '';
    showError('');
    $('msg-input').disabled = false;
    $('send-btn').disabled = false;
    $('msg-input').value = '';
    $('awb-input').focus();
  });

  // Support /chat?awb=... links: prefill and start the chat.
  const awbParam = new URLSearchParams(location.search).get('awb');
  if (awbParam) {
    $('awb-input').value = awbParam.trim().slice(0, 64);
    $('start-form').requestSubmit();
  }
})();
