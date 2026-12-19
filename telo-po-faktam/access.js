/* Оферта, политика и согласие не грузят telo.js: у кого тариф уже открыт, бесплатный урок не предлагаем и здесь. */
(function () {
  try {
    if (!window.localStorage.getItem('telo_course_session_v1') || !window.localStorage.getItem('telo_course_tier_v1')) return;
  } catch (e) { return; }
  var head = document.querySelector('.ae-top .btn');
  if (head) { head.removeAttribute('data-bot'); head.textContent = 'Мои уроки'; head.setAttribute('href', '/telo-po-faktam/learn/'); }
})();
