// =====================================================================
// イキテル  notify.js
// 画面を開いている間に出す通知と、定期通知の時刻を受け持つ。
//
// ■ 外部のライブラリ
//   通知の表示には Notyf（MIT ライセンス）を使う。
//   https://github.com/caroso1222/notyf
//   index.html で CDN から読み込み、ここでは new Notyf(...) と notyf.open(...) を呼ぶだけ。
//
// ■ 出す通知
//   ・電気がついた／消えた            … 「今日 10:33 に点灯しました」（8秒で消える）
//                                       一度知らせたら4時間は知らせず、回数だけ数えて次の知らせに添える
//   ・16時間、電気の動きがない        … 閉じるまで残す
//   ・留守中なので16時間の通知を止めた … 8秒で消える
//   ・定期通知（設定画面で決めた時刻） … その時刻の様子を、閉じるまで残す
// =====================================================================


// ---------------------------------------------------------------------
// 定期通知の時刻（設定画面と見守り画面の両方で使う）
// 時刻は "HH:MM" の配列にして、このブラウザーの localStorage に保存する。
// ---------------------------------------------------------------------
class NotifySchedule {
  static STORAGE_KEY = 'ikiteru-theme1-b-7:notify-times';
  static MAX_TIMES = 5;

  // 保存されている時刻（早い順）。読めないときは空
  static load() {
    try {
      const saved = JSON.parse(localStorage.getItem(NotifySchedule.STORAGE_KEY) ?? '[]');
      return NotifySchedule.normalize(Array.isArray(saved) ? saved : []);
    } catch {
      return [];
    }
  }

  // 保存して、実際に保存した時刻を返す（保存できなければ例外を投げる）
  static save(times) {
    const normalized = NotifySchedule.normalize(times);
    localStorage.setItem(NotifySchedule.STORAGE_KEY, JSON.stringify(normalized));
    return normalized;
  }

  // "HH:MM" の形だけを残し、重複を除いて早い順に並べる
  static normalize(times) {
    const valid = times
      .map((time) => String(time).trim().slice(0, 5))
      .filter((time) => /^([01]\d|2[0-3]):[0-5]\d$/.test(time));
    return [...new Set(valid)].sort().slice(0, NotifySchedule.MAX_TIMES);
  }

  // from より後、to まで（to を含む）に来た通知時刻のうち、いちばん新しいもの。なければ null
  // （デモで時計を何時間も進めたときに、通知が何件もまとめて出ないようにする）
  static latestBetween(times, from, to) {
    if (times.length === 0) return null;
    const latestFirst = [...times].sort().reverse();
    const day = new Date(to);
    day.setHours(0, 0, 0, 0);

    while (day.getTime() + 24 * 60 * 60 * 1000 > from.getTime()) {
      for (const time of latestFirst) {
        const [hours, minutes] = time.split(':').map(Number);
        const at = new Date(day);
        at.setHours(hours, minutes, 0, 0);
        if (at <= from) return null;
        if (at <= to) return at;
      }
      day.setDate(day.getDate() - 1);
    }
    return null;
  }
}


// ---------------------------------------------------------------------
// 見守り画面の通知
// ---------------------------------------------------------------------
class IkiteruNotifier {
  // 通知の種類ごとの色と、表示しておく時間（0 は閉じるまで残す）
  static TYPES = [
    { type: 'light',    background: '#1F2937', duration: 8000 }, // 点灯・消灯
    { type: 'quiet',    background: '#4B5563', duration: 8000 }, // 留守中で止めた
    { type: 'alert',    background: '#B45309', duration: 0 },    // 16時間
    { type: 'schedule', background: '#155E33', duration: 0 },    // 定期通知
  ];

  // 画面が隠れている間（ログインの確認中など）に届いたら、表示されるまで待たせる種類
  static WAIT_WHILE_HIDDEN = ['alert'];

  // 点灯・消灯の知らせを、一度出してから次に出すまでにあける時間（分）
  // 何度かのトイレの点灯・消灯が1回の知らせにまとまり、
  // 起きている間の知らせが1日に数回に収まる長さとして4時間（240分）にしている
  static LIGHT_NOTICE_INTERVAL_MIN = 240;

  // now: アプリの時計（デモの早送りを含む）
  // container: この要素が見えている間だけ通知を出す（ログインできるまでは隠れている）
  constructor({ now, container }) {
    this.now = now;
    this.container = container;
    this.waiting = [];
    this.lastCheckAt = now(); // 定期通知の時刻を、どこまで確かめたか
    this.lastLightNoticeAt = null; // 点灯・消灯を最後に知らせた時刻
    this.skippedLightCount = 0;    // そのあと知らせずに数えた点灯・消灯の回数

    if (typeof Notyf === 'function') {
      this.notyf = new Notyf({
        position: { x: 'center', y: 'top' },
        dismissible: true,
        ripple: false,
        types: IkiteruNotifier.TYPES,
      });
    } else {
      this.notyf = null;
      console.warn('[イキテル] 通知ライブラリを読み込めなかったため、通知はコンソールに出します');
    }

    // 画面が表示されたら、待たせていた通知を出す
    new MutationObserver(() => this.showWaiting())
      .observe(container, { attributes: true, attributeFilter: ['hidden'] });
  }

  // 電気がついた／消えた（eventText: 「点灯」「消灯」、timeText: 「今日 10:33」）
  // 前回知らせてから一定時間たっていなければ知らせず、回数だけ数えておく。
  // 次に知らせるとき、知らせなかった回数を添える（記録の一覧にはすべて残る）
  lightChanged(eventText, timeText) {
    const t = this.now();
    const interval = IkiteruNotifier.LIGHT_NOTICE_INTERVAL_MIN * 60 * 1000;
    const tooSoon = this.lastLightNoticeAt !== null && t - this.lastLightNoticeAt < interval;
    if (tooSoon || !this.isActive()) {
      this.skippedLightCount += 1;
      return;
    }

    const lines = [`${timeText} に${eventText}しました`];
    if (this.skippedLightCount > 0) {
      lines.push(`ほかに、知らせなかった点灯・消灯が ${this.skippedLightCount} 回ありました`);
    }
    this.show('light', lines);
    this.lastLightNoticeAt = t;
    this.skippedLightCount = 0;
  }

  // 16時間、電気の動きがなかった
  noActivity(hours) {
    this.show('alert', [
      `${hours}時間、トイレの電気のオン・オフがありません`,
      '様子を確認してください',
    ]);
  }

  // 16時間たったが、留守中なので知らせを止めた
  skippedWhileAway(hours) {
    this.show('quiet', [`${hours}時間、電気のオン・オフがありませんが、留守中のため通知を止めています`]);
  }

  // 定期通知：設定した時刻をまたいでいたら、今の様子を1回だけ知らせる
  // summary: { label: 状態の文言, lastChange: 最後に電気が動いた時刻の文言, away: 留守中か }
  checkSchedule(summary) {
    const t = this.now();
    const due = NotifySchedule.latestBetween(NotifySchedule.load(), this.lastCheckAt, t);
    this.lastCheckAt = t;
    if (!due || !this.isActive()) return;

    this.show('schedule', [
      `${due.getHours()}:${String(due.getMinutes()).padStart(2, '0')} の定期通知：${summary.label}${summary.away ? '（留守中）' : ''}`,
      `最後に電気がついた・消えた：${summary.lastChange}`,
    ]);
  }

  // ---- ここから下は内部で使う ----

  isActive() {
    return !this.container.hidden;
  }

  // lines: 1行ずつの文字（HTMLとしては扱わない）
  show(type, lines) {
    if (!this.isActive()) {
      if (IkiteruNotifier.WAIT_WHILE_HIDDEN.includes(type)) this.waiting.push({ type, lines });
      return;
    }
    if (!this.notyf) {
      console.log(`[イキテル] ${lines.join(' ')}`);
      return;
    }
    // Notyf は message を HTML として入れるので、文字はエスケープしてから渡す
    this.notyf.open({ type, message: lines.map(IkiteruNotifier.escapeHtml).join('<br>') });
    this.labelCloseButtons();
  }

  showWaiting() {
    if (!this.isActive()) return;
    this.waiting.splice(0).forEach(({ type, lines }) => this.show(type, lines));
  }

  // ライブラリの「×」ボタンには名前がないので、読み上げ用に付ける
  labelCloseButtons() {
    document.querySelectorAll('.notyf__dismiss-btn:not([aria-label])').forEach((button) => {
      button.type = 'button';
      button.setAttribute('aria-label', '通知を閉じる');
    });
  }

  static escapeHtml(text) {
    return String(text).replace(/[&<>"']/g, (char) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    })[char]);
  }
}
