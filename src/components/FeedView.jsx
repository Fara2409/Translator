// Лента перевода: последняя фраза закреплена крупно и не уезжает,
// ниже — история (новые сверху), её можно листать.
// Используется и в комнате, и в быстром переводе.
import { useEffect, useState } from 'react';
import { splitFeed, PAUSE_MS, pinnedSize } from '../room/feed.js';

export default function FeedView({ t, cards, labelFor, emptyText }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000); // «говорит…» гаснет само
    return () => clearInterval(id);
  }, []);

  const { pinned, history } = splitFeed(cards);
  if (!pinned) return <div className="feedview"><p className="muted feed__empty">{emptyText}</p></div>;

  const talking = now - pinned.lastAt < PAUSE_MS + 500;
  const main = pinned.translation || pinned.original;
  const sub = pinned.translation ? pinned.original : '';

  return (
    <div className="feedview">
      <article className={'pinned' + (pinned.mine ? ' pinned--mine' : '')} aria-live="polite">
        <div className="card__who">
          {labelFor(pinned)}
          {talking && <span className="card__live"> ● {t('speakingNow')}</span>}
        </div>
        <div className="pinned__main" style={{ fontSize: pinnedSize(main) }}>{main}</div>
        {sub && <div className="pinned__sub">{sub}</div>}
      </article>

      {history.length > 0 && (
        <section className="history">
          <div className="history__title">{t('earlier')}</div>
          {history.map((c) => (
            <article key={c.id} className="hist">
              <span className="hist__who">{labelFor(c)}: </span>
              <span className="hist__main">{c.translation || c.original}</span>
              {c.translation && <div className="hist__sub">{c.original}</div>}
            </article>
          ))}
        </section>
      )}
    </div>
  );
}
