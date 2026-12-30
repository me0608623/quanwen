'use client';
import { useEffect, useState } from 'react';
import { memberApi } from '@/lib/hub';
import { achievement } from '@/lib/reader-journal';
import { Animal } from './paper-friends';
import s from './reader-journal.module.css';
type Item = { key: string; price: number; owned: boolean };
type Profile = { balance: number; skin: string; completed: number; catalog: Item[] };
const names: Record<string, string> = {
  cat: '橘子貓',
  bunny: '雪兔',
  bear: '小熊',
  fox: '秋日狐',
  panda: '竹葉熊貓',
  tiger: '小老虎',
};
const load = () => memberApi<Profile>('members/hub', { action: 'closet' });
export function Journal({ shop = false, earned }: { shop?: boolean; earned?: number }) {
  const [user, set] = useState<Profile>();
  const [selected, choose] = useState<Item>();
  const [message, say] = useState('');
  const [busy, lock] = useState(false);
  useEffect(() => {
    let active = true;
    void load()
      .then((u) => {
        if (active) set(u);
      })
      .catch((e) => {
        if (active) say(e.message);
      });
    return () => {
      active = false;
    };
  }, []);
  if (!user) return <div role="status">{message || '整理填答紀錄中…'}</div>;
  const { title, next } = achievement(user.completed);
  async function wear(item: Item) {
    lock(true);
    say('');
    try {
      await memberApi('members/hub', {
        action: 'wear',
        skin: item.key,
        cost: item.owned ? 0 : item.price,
        confirm: item.owned ? undefined : '兌換頭貼',
      });
      choose(undefined);
      set(await load());
      say(`已換上${names[item.key]}${item.owned ? '' : '，扣除 ' + item.price + ' 問幣'}。`);
    } catch (error) {
      say((error as Error).message);
      choose(undefined);
      await load()
        .then(set)
        .catch(() => {});
    } finally {
      lock(false);
    }
  }
  return (
    <div id={shop ? 'portraits' : undefined} className={s.book}>
      <div className={s.line}>
        <div className={s.portrait}>
          <Animal skin={user.skin} />
        </div>
        <div className={s.identity}>
          <small>填答者稱號　·　有效填答 {user.completed} 份</small>
          <strong>{title}</strong>
          {next ? (
            <>
              <progress value={user.completed} max={next[0]} aria-label="下一個稱號進度" />
              <small>
                再完成 {next[0] - user.completed} 份就能獲得「{next[1]}」
              </small>
            </>
          ) : (
            <small>已集齊所有稱號</small>
          )}
        </div>
        <div className={s.amount}>
          <small>{earned === undefined ? '可用餘額' : '填答累積實收'}</small>
          <strong>{(earned ?? user.balance).toLocaleString('zh-TW')} 問幣</strong>
          {!shop && <a href="/account#portraits">更換頭貼 →</a>}
        </div>
      </div>
      {shop && (
        <>
          <h2>我的頭貼</h2>
          <small>頭貼用於個人頁面，不隨討論化名公開。兌換後可永久換用。</small>
          <div className={s.grid}>
            {user.catalog.map((item) => (
              <button
                key={item.key}
                type="button"
                aria-pressed={(selected?.key ?? user.skin) === item.key}
                disabled={busy}
                onClick={() => {
                  choose(user.skin === item.key ? undefined : item);
                  say('');
                }}
              >
                <Animal skin={item.key} />
                {names[item.key]}
                <small>
                  {item.key === user.skin
                    ? '使用中'
                    : item.owned
                      ? item.price
                        ? '已擁有'
                        : '免費'
                      : item.price + ' 問幣'}
                </small>
              </button>
            ))}
          </div>
          {selected && (
            <div className={s.actions}>
              <span>
                {selected.owned
                  ? '換上' + names[selected.key] + '？'
                  : user.balance < selected.price
                    ? '還差 ' + (selected.price - user.balance) + ' 問幣'
                    : '兌換「' + names[selected.key] + '」後剩 ' + (user.balance - selected.price) + ' 問幣'}
              </span>
              <button type="button" disabled={busy} onClick={() => choose(undefined)}>
                取消
              </button>
              <button
                type="button"
                disabled={busy || (!selected.owned && user.balance < selected.price)}
                onClick={() => void wear(selected)}
              >
                {selected.owned ? '確認更換' : '確認花費 ' + selected.price + ' 問幣'}
              </button>
            </div>
          )}
          <p role="status">{message}</p>
        </>
      )}
    </div>
  );
}
type Guest = { name: string; mine: boolean; total: number };
type Room = {
  owner: boolean;
  listed: boolean;
  roster: boolean;
  discussion: boolean;
  people: Guest[];
  posts: { id: string; content: string; created: string; name: string; mine: boolean }[];
};
export function Lounge({ id, auto = false }: { id: string; auto?: boolean }) {
  const [open, toggle] = useState(auto);
  return (
    <div className={s.room}>
      {!auto && (
        <button type="button" aria-expanded={open} onClick={() => toggle(!open)}>
          {open ? '收起交流區' : '交卷後討論與參與名單'}
        </button>
      )}
      {open && <Conversation key={id} id={id} quiet={auto} />}
    </div>
  );
}
function Conversation({ id, quiet }: { id: string; quiet: boolean }) {
  const [room, set] = useState<Room>();
  const [content, write] = useState('');
  const [message, say] = useState('');
  const [busy, lock] = useState(true);
  const read = () => memberApi<Room>('members/hub', { action: 'lounge', id });
  useEffect(() => {
    let active = true;
    void memberApi<Room>('members/hub', { action: 'lounge', id })
      .then((r) => {
        if (active) set(r);
      })
      .catch((e) => {
        if (active) say(e.message);
      })
      .finally(() => {
        if (active) lock(false);
      });
    return () => {
      active = false;
    };
  }, [id]);
  async function update(action?: string, extra?: object) {
    lock(true);
    say('');
    try {
      if (action) await memberApi('members/hub', { action, id, ...extra });
      if (action === 'comment') write('');
      set(await read());
    } catch (e) {
      say((e as Error).message);
      if (!action) set(undefined);
    } finally {
      lock(false);
    }
  }
  if (!room)
    return quiet && !message ? null : (
      <p role="status">
        {message || '開啟中…'}{' '}
        {!busy && (
          <button type="button" onClick={() => void update()}>
            重試
          </button>
        )}
      </p>
    );
  if (!room.discussion && !room.roster && !room.listed)
    return quiet ? null : <small>這份問卷沒有開放交流。</small>;
  return (
    <div className={s.board}>
      <div className={s.actions}>
        <b>交卷後交流</b>
        <button type="button" disabled={busy} onClick={() => void update()}>
          重新整理
        </button>
      </div>
      <small>只有發卷者與已交卷的會員可以查看。每份問卷使用不同化名。</small>
      {(room.roster || room.listed) && (
        <>
          <div className={s.actions}>
            <b>自願參與名單{room.roster ? ' · ' + (room.people[0]?.total ?? 0) + ' 人' : ' · 已關閉'}</b>
            {!room.owner && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void update('roster', { listed: !room.listed })}
              >
                {room.listed ? '退出名單' : '以化名加入名單'}
              </button>
            )}
          </div>
          <div className={s.people}>
            {room.people.map((g) => (
              <span key={g.name}>
                {g.name}
                {g.mine ? '（我）' : ''}
              </span>
            ))}
          </div>
          {(room.people[0]?.total ?? 0) > 100 && <small>顯示前 100 人</small>}
        </>
      )}
      {room.discussion && (
        <>
          <b>討論區</b>
          <small>
            留言會顯示{room.owner ? '「發卷者」' : '本卷化名，不會自動加入名單'}
            。請勿留下個資、聯絡方式或作答內容。
          </small>
          <textarea
            aria-label="討論留言"
            rows={2}
            value={content}
            disabled={busy}
            maxLength={300}
            onChange={(e) => write(e.target.value.replace(/[\r\n]/g, ' '))}
            placeholder="分享填答心得，或說說對題目的建議…"
          />
          <div className={s.actions}>
            <small>{content.length} / 300</small>
            <button
              type="button"
              disabled={busy || !content.trim()}
              onClick={() => void update('comment', { content })}
            >
              發表留言
            </button>
          </div>
          {!room.posts.length ? <small>還沒有留言。</small> : <small>最新 {room.posts.length} 則留言</small>}
          {room.posts.map((post) => (
            <div key={post.id} className={s.post}>
              <div className={s.actions}>
                <small>
                  {post.name}
                  {post.mine ? '（我）' : ''}　{new Date(post.created).toLocaleString('zh-TW')}
                </small>
                {(room.owner || post.mine) && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void update('hidePost', { post: post.id })}
                  >
                    {post.mine ? '收回' : '隱藏留言'}
                  </button>
                )}
              </div>
              <p>{post.content}</p>
            </div>
          ))}
        </>
      )}
      {message && <p role="alert">{message}</p>}
    </div>
  );
}
