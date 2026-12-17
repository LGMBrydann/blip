const SITE = 'https://raw.githubusercontent.com/LGMBrydann/blip/main/'; // Yapnook
const FILES = { '': ['index.html', 'text/html'], 'manifest.webmanifest': ['manifest.webmanifest', 'application/manifest+json'], 'icon.svg': ['icon.svg', 'image/svg+xml'], 'sw.js': ['sw.js', 'text/javascript'] };
const EMOJI = ['❤️', '😂', '🔥', '😮', '😢'];
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const fail = (error, status = 400) => json({ error }, status);
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
const bytes = new TextEncoder();
const sha = async s => hex(await crypto.subtle.digest('SHA-256', bytes.encode(s)));
async function hashPass(pass, salt) {
  const key = await crypto.subtle.importKey('raw', bytes.encode(pass), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: bytes.encode(salt), iterations: 25000 }, key, 256));
}
const clip = (v, n) => typeof v === 'string' ? v.trim().slice(0, n) : '';

export default {
  async fetch(req, env) {
    const url = new URL(req.url), path = url.pathname.slice(1);
    if (path in FILES && req.method === 'GET') {
      const [file, type] = FILES[path];
      const res = await fetch(SITE + file, { cf: { cacheTtl: 60 } });
      return new Response(res.body, { status: res.status, headers: { 'content-type': type + '; charset=utf-8', 'x-content-type-options': 'nosniff' } });
    }
    const db = env.DB;
    const q = (sql, ...args) => db.prepare(sql).bind(...args);
    const all = async (sql, ...args) => (await q(sql, ...args).all()).results;
    const [api, action, id] = path.split('/');
    if (api !== 'api') return fail('Not found', 404);

    // Photos load by unguessable post id, since <img> cannot send a login header.
    if (action === 'img') {
      const row = await q('SELECT image FROM posts WHERE id=?', id).first();
      if (!row?.image) return fail('Not found', 404);
      const data = Uint8Array.from(atob(row.image), c => c.charCodeAt(0));
      return new Response(data, { headers: { 'content-type': 'image/jpeg', 'cache-control': 'private, max-age=86400', 'x-content-type-options': 'nosniff' } });
    }
    let body = {};
    if (req.method === 'POST') {
      if (Number(req.headers.get('content-length')) > 600000) return fail('Too large', 413);
      try { body = await req.json() || {}; } catch { return fail('Bad request'); }
    }
    const login = async userId => {
      const token = crypto.randomUUID() + crypto.randomUUID();
      await q('INSERT INTO sessions VALUES(?,?,?)', await sha(token), userId, Date.now()).run();
      return json({ token });
    };
    if (action === 'signup' || action === 'login') {
      const name = clip(body.name, 20), pass = typeof body.pass === 'string' ? body.pass.slice(0, 100) : '';
      const user = await q('SELECT * FROM users WHERE name=?', name).first();
      if (action === 'login') {
        if (user && user.locked > Date.now()) return fail('Too many tries. Wait 15 minutes.', 429);
        if (!user || await hashPass(pass, user.salt) !== user.pass) {
          if (user) await q('UPDATE users SET fails=(fails+1)%10, locked=CASE WHEN fails>=9 THEN ? ELSE 0 END WHERE id=?', Date.now() + 900000, user.id).run();
          return fail('Wrong name or password', 401);
        }
        await q('UPDATE users SET fails=0 WHERE id=?', user.id).run();
        return login(user.id);
      }
      if (!env.INVITE_CODE || body.code !== env.INVITE_CODE) return fail('Wrong invite code', 403);
      if (!/^[\p{L}\p{N}_ .-]{2,20}$/u.test(name)) return fail('Names are 2 to 20 letters or numbers');
      if (pass.length < 8) return fail('Password needs at least 8 characters');
      if (user) return fail('That name is taken');
      const uid = crypto.randomUUID(), salt = crypto.randomUUID();
      // The first account created is the admin.
      await q('INSERT INTO users(id,name,pass,salt,admin) VALUES(?,?,?,?,(SELECT COUNT(*)=0 FROM users))', uid, name, await hashPass(pass, salt), salt).run();
      return login(uid);
    }

    const token = await sha((req.headers.get('authorization') || '').slice(7));
    const me = await q('SELECT u.id,u.name,u.emoji,u.bio,u.admin FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.time>?', token, Date.now() - 30 * 864e5).first();
    if (!me) return fail('Please sign in', 401);

    if (action === 'feed') {
      const recent = '(SELECT id FROM posts ORDER BY pinned DESC,time DESC LIMIT 100)';
      const [posts, replies, reactions, votes, saves] = await Promise.all([
        all('SELECT p.id,p.user_id,p.text,p.image<>\'\' AS hasImage,p.poll,p.pinned,p.edited,p.time,u.name,u.emoji,o.text AS qtext,ou.name AS qname FROM posts p JOIN users u ON u.id=p.user_id LEFT JOIN posts o ON o.id=p.quote_id LEFT JOIN users ou ON ou.id=o.user_id ORDER BY p.pinned DESC,p.time DESC LIMIT 100'),
        all(`SELECT r.id,r.post_id,r.user_id,r.text,r.time,u.name,u.emoji FROM replies r JOIN users u ON u.id=r.user_id WHERE r.post_id IN ${recent} ORDER BY r.time`),
        all(`SELECT * FROM reactions WHERE post_id IN ${recent}`),
        all(`SELECT * FROM votes WHERE post_id IN ${recent}`),
        all('SELECT post_id FROM saves WHERE user_id=?', me.id)
      ]);
      const saved = new Set(saves.map(s => s.post_id));
      const emotes = await all('SELECT name,id FROM emotes LIMIT 500');
      return json({ me, emotes, posts: posts.map(p => {
        const mine = p.user_id === me.id, rx = reactions.filter(r => r.post_id === p.id), pv = votes.filter(v => v.post_id === p.id);
        const counts = {};
        rx.forEach(r => counts[r.emoji] = (counts[r.emoji] || 0) + 1);
        return {
          id: p.id, name: p.name, emoji: p.emoji, text: p.text, time: p.time, edited: !!p.edited, pinned: !!p.pinned, mine,
          canDelete: mine || !!me.admin, saved: saved.has(p.id), counts, reaction: rx.find(r => r.user_id === me.id)?.emoji || '',
          image: p.hasImage ? '/api/img/' + p.id : '', quote: p.qname ? { name: p.qname, text: p.qtext || '(photo or poll)' } : null,
          poll: p.poll ? { voted: pv.find(v => v.user_id === me.id)?.choice ?? null, options: JSON.parse(p.poll).map((text, i) => ({ text, votes: pv.filter(v => v.choice === i).length })) } : null,
          replies: replies.filter(r => r.post_id === p.id).map(r => ({ id: r.id, name: r.name, emoji: r.emoji, text: r.text, time: r.time, canDelete: r.user_id === me.id || !!me.admin }))
        };
      }) });
    }
    if (req.method !== 'POST') return fail('Not found', 404);
    const done = () => json({ ok: true });

    if (action === 'logout') { await q('DELETE FROM sessions WHERE token=?', token).run(); return done(); }
    if (action === 'profile') { await q('UPDATE users SET emoji=?,bio=? WHERE id=?', clip(body.emoji, 8), clip(body.bio, 100), me.id).run(); return done(); }
    if (action === 'emote') {
      const name = clip(body.name, 100);
      if (!/^\S{1,100}$/.test(name) || !/^[0-9A-Za-z]{24,32}$/.test(body.id || '')) return fail('Bad emote');
      await q('INSERT OR IGNORE INTO emotes(name,id) VALUES(?,?)', name, body.id).run();
      const kept = await q('SELECT id FROM emotes WHERE name=?', name).first();
      return kept.id === body.id ? done() : fail('A different emote already uses that name');
    }
    const last = await q('SELECT MAX(time) AS t FROM (SELECT time FROM posts WHERE user_id=?1 UNION ALL SELECT time FROM replies WHERE user_id=?1)', me.id).first();
    const tooFast = Date.now() - (last?.t || 0) < 3000;
    if (action === 'post') {
      if (tooFast) return fail('Slow down a little', 429);
      const text = clip(body.text, 280), image = typeof body.image === 'string' ? body.image.replace(/^data:image\/jpeg;base64,/, '') : '';
      const poll = Array.isArray(body.poll) ? body.poll.map(o => clip(o, 40)).filter(Boolean).slice(0, 4) : [];
      if (image.length > 500000 || !/^[A-Za-z0-9+/=]*$/.test(image)) return fail('Photo is too large');
      if (poll.length === 1) return fail('A poll needs two choices');
      const quote = clip(body.quote, 40);
      if (!text && !image && !poll.length && !quote) return fail('Write something first');
      await q('INSERT INTO posts(id,user_id,text,image,poll,quote_id,time) VALUES(?,?,?,?,?,?,?)', crypto.randomUUID(), me.id, text, image, poll.length ? JSON.stringify(poll) : '', quote, Date.now()).run();
      return done();
    }
    const post = await q('SELECT id,user_id,poll FROM posts WHERE id=?', id).first();
    if (action === 'delreply') {
      await q('DELETE FROM replies WHERE id=?1 AND (user_id=?2 OR ?3=1)', id, me.id, me.admin).run();
      return done();
    }
    if (!post) return fail('That post is gone', 404);
    const own = post.user_id === me.id;
    if (action === 'reply') {
      const text = clip(body.text, 280);
      if (!text) return fail('Write something first');
      if (tooFast) return fail('Slow down a little', 429);
      await q('INSERT INTO replies VALUES(?,?,?,?,?)', crypto.randomUUID(), id, me.id, text, Date.now()).run();
    } else if (action === 'react') {
      if (EMOJI.includes(body.emoji)) await q('INSERT OR REPLACE INTO reactions VALUES(?,?,?)', id, me.id, body.emoji).run();
      else await q('DELETE FROM reactions WHERE post_id=? AND user_id=?', id, me.id).run();
    } else if (action === 'vote') {
      const n = post.poll ? JSON.parse(post.poll).length : 0;
      if (!Number.isInteger(body.choice) || body.choice < 0 || body.choice >= n) return fail('Bad choice');
      await q('INSERT OR IGNORE INTO votes VALUES(?,?,?)', id, me.id, body.choice).run();
    } else if (action === 'save') {
      await q(body.on ? 'INSERT OR IGNORE INTO saves VALUES(?,?)' : 'DELETE FROM saves WHERE post_id=? AND user_id=?', id, me.id).run();
    } else if (action === 'pin' && me.admin) {
      await q('UPDATE posts SET pinned=1-pinned WHERE id=?', id).run();
    } else if (action === 'edit' && own) {
      const text = clip(body.text, 280);
      if (!text) return fail('Write something first');
      await q('UPDATE posts SET text=?,edited=1 WHERE id=?', text, id).run();
    } else if (action === 'delete' && (own || me.admin)) {
      await db.batch(['replies', 'reactions', 'votes', 'saves'].map(t => q(`DELETE FROM ${t} WHERE post_id=?`, id)).concat(q('DELETE FROM posts WHERE id=?', id)));
    } else return fail('Not allowed', 403);
    return done();
  }
};
