// Посредник для сборщика выплат: Bybit закрыт для адресов США, а Apps Script
// ходит из США. Эта функция работает во Франкфурте (см. vercel.json) и
// пересылает ТОЛЬКО публичный запрос стакана ByBit Odds:
//   GET /api/orderbook?symbol=BTCUSDT-5MIN-UP
// Других адресов не открывает, ключей и логинов не хранит.
const SYMBOL = /^[A-Z0-9]{2,12}USDT-\d{1,3}MIN-(UP|DOWN)$/;

module.exports = async (req, res) => {
  const symbol = String((req.query && req.query.symbol) || '');
  if (!SYMBOL.test(symbol)) {
    res.status(400).json({ retCode: -1, retMsg: 'bad symbol' });
    return;
  }
  try {
    const r = await fetch('https://api.bybit.com/v5/event/orderbook?symbol=' + symbol, {
      headers: { Accept: 'application/json' }
    });
    const text = await r.text();
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'no-store');
    res.status(r.status).send(text);
  } catch (e) {
    res.status(502).json({ retCode: -1, retMsg: 'upstream error' });
  }
};
