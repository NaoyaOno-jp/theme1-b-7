// =====================================================================
// イキテル  notify-settings.js
// 設定画面で、定期通知の時刻を追加・削除・保存する（保存先は notify.js の NotifySchedule）。
// ログインの確認は login.js が行う。名前のフォームが表示されたら、この欄も表示する。
// =====================================================================
(() => {
  const section = document.getElementById('notifySettings');
  const nameForm = document.getElementById('watchedNameForm');
  if (!section || !nameForm) return;

  const form = document.getElementById('notifyTimeForm');
  const list = document.getElementById('notifyTimeList');
  const empty = document.getElementById('notifyEmpty');
  const addButton = document.getElementById('addNotifyTime');
  const status = document.getElementById('notifyStatus');
  const error = document.getElementById('notifyError');

  // ログインが確認できた（名前のフォームが見えた）ときだけ表示する
  function syncVisibility() {
    section.hidden = nameForm.hidden;
  }

  // 時刻の行を1つ足す
  function addRow(value = '') {
    const row = document.createElement('li');
    row.className = 'notify-time';

    const input = document.createElement('input');
    input.type = 'time';
    input.required = true;
    input.value = value;
    input.addEventListener('input', clearMessages);

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'notify-remove';
    remove.textContent = '削除';
    remove.addEventListener('click', () => {
      row.remove();
      refresh();
      addButton.focus();
    });

    row.append(input, remove);
    list.appendChild(row);
    refresh();
    return input;
  }

  // 行の番号（読み上げ用）、「時刻を追加」の可否、空のときの案内を整える
  function refresh() {
    const rows = [...list.children];
    rows.forEach((row, index) => {
      row.querySelector('input').setAttribute('aria-label', `通知時刻 ${index + 1}`);
      row.querySelector('button').setAttribute('aria-label', `通知時刻 ${index + 1} を削除`);
    });
    addButton.disabled = rows.length >= NotifySchedule.MAX_TIMES;
    empty.hidden = rows.length > 0;
    clearMessages();
  }

  function clearMessages() {
    status.textContent = '';
    error.textContent = '';
  }

  addButton.addEventListener('click', () => addRow().focus());

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const values = [...list.querySelectorAll('input')].map((input) => input.value);
    if (values.some((value) => !value)) {
      error.textContent = '時刻を入力するか、使わない行を削除してください';
      return;
    }

    try {
      const saved = NotifySchedule.save(values);
      list.replaceChildren();       // 重複を除き、早い順に並べ直して表示する
      saved.forEach((time) => addRow(time));
      status.textContent = saved.length
        ? `保存しました（毎日 ${saved.join('、')}）`
        : '定期通知をオフにしました';
    } catch {
      error.textContent = '通知時刻を保存できませんでした。ブラウザーの保存設定を確認してください';
    }
  });

  NotifySchedule.load().forEach((time) => addRow(time));
  refresh();

  new MutationObserver(syncVisibility)
    .observe(nameForm, { attributes: true, attributeFilter: ['hidden'] });
  syncVisibility();
})();
