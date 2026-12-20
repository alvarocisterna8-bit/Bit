// ╔══════════════════════════════════════════╗
// ║        🤖  BOT DE WHATSAPP - BAILEYS      ║
// ╚══════════════════════════════════════════╝
import makeWASocket, {
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
  downloadContentFromMessage,
  normalizeMessageContent,
  jidNormalizedUser,
  makeCacheableSignalKeyStore,
  Browsers
} from '@whiskeysockets/baileys'
import { Boom } from '@hapi/boom'
import pino from 'pino'
import readline from 'readline'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { fileURLToPath } from 'url'
import { randomBytes } from 'crypto'
import { execFile, spawn } from 'child_process'

// ─────────────── ⚙️ CONFIGURACIÓN ───────────────
const CONFIG = {
  botName: '✨ MiBot ✨',
  stickerPack: 'MiBot 🤖',
  stickerAuthor: 'Hecho con Baileys 💖',
  // Medida oficial del sticker en WhatsApp (512x512)
  stickerSize: 512,
  currency: '🪙',
  startMoney: 100,
  workCooldown: 10 * 60 * 1000, // 10 min
  crimeCooldown: 15 * 60 * 1000, // 15 min
  deafIdleMin: 25, // minutos sin recibir NADA mientras otros bots sí reciben: se reconecta esa sesión (sesión "sorda")
  maxMsgAgeMin: 30, // minutos: un bot al que le llega un mensaje tarde igual lo responde (si ningún otro bot ya lo respondió)
  fishCooldown: 6 * 60 * 1000, // /pescar
  mineCooldown: 8 * 60 * 1000, // /minar
  begCooldown: 3 * 60 * 1000, // /mendigar
  weeklyCooldown: 7 * 24 * 60 * 60 * 1000, // /semanal
  minBet: 10,
  prefix: '/', // prefijo de los comandos
  robCooldown: 10 * 60 * 1000, // 10 min entre /rob a jugadores
  heistCooldown: 8 * 60 * 1000, // 8 min (referencia)
  wantedDuration: 12 * 60 * 1000, // 12 min que la policía te sigue buscando tras un robo
  wantedPenaltyPerStar: 14, // -14% de chance de éxito en robos por cada estrella de búsqueda
  weaponLossChance: 50, // % de perder el arma si te atrapan en un /robar
  vehicleLossChance: 25, // % de perder el vehículo con el que fuiste si te atrapan
  playerRobWeaponLoss: 25, // % de perder el arma si falla un /rob a un jugador
  policeWindow: 15 * 1000, // tiempo para responder cuando llega la policía
  crewLootFactor: 0.8, // en banda, cada uno cobra el 80% de su botín (pero hay más chances de éxito)
  crewChanceBonus: 5, // +% de éxito por cada amigo (máx +20%)
  maxCrew: 4, // amigos máximos en /ircf
  inviteWindow: 60 * 1000, // tiempo para usar /aceptar
  minRobTarget: 50, // mínimo que tiene que tener en mano la víctima de /rob
  travelSecsPerKm: 60, // segundos que tarda a pie cada km (los vehículos lo dividen por su velocidad). Cada robo tiene su propia distancia
  jailMinMinutes: 10, // condena mínima
  jailMaxMinutes: 24 * 60, // condena máxima: 1 día entero
  bailRate: 0.1, // la fianza completa es el 10% del botín máximo del robo (baja a medida que pasa el tiempo)
  impoundFeeRate: 0.25, // recuperar un vehículo confiscado cuesta el 25% de su precio
  impoundWeaponFeeRate: 0.3, // recuperar un arma confiscada cuesta el 30% de su precio
  billPeriod: 12 * 60 * 60 * 1000, // cada cuánto llegan las facturas de la casa
  billGrace: 6 * 60 * 60 * 1000, // plazo para pagar antes de que corten el servicio
  // true = el número del bot también cuenta como persona (si usás tu propio número como bot, dejalo en true)
  botCountsAsPerson: true,
  // Dueño(s) REAL(ES) del bot (con código de país, solo números). Solo ellos usan los comandos de dueño.
  // Los amigos que vinculen su número con /vincular usan el bot normal pero NO son dueños.
  // Si lo dejás vacío, se pregunta una vez por consola (o usá la variable OWNER_NUMBER).
  ownerNumbers: ['5493548411538'],
  lockpickPrice: 150, // precio de cada ganzúa en la armería
  escapeChance: 50, // % de escapar de la cárcel (con esposas) estando solo (1 solo intento por condena)
  escapeChanceHelped: 75, // % de escapar si un amigo con ganzúas te espera en la cárcel (/ir carcel)
  escapeFailMinutes: 60, // minutos que se suman a la condena si el escape falla (1 hora extra)
  reoffendJailExtraMinutes: 90, // minutos extra si ya te fugaste antes y te vuelven a agarrar
  jailTripSecs: 30, // segundos que tarda un amigo en llegar a la cárcel con /ir carcel
  sleepPerDay: 10, // usos de /dormir por día (sin cooldown entre usos)
  maxRoommates: 3, // compañeros de casa además del dueño
  houseInviteWindow: 5 * 60 * 1000 // tiempo para usar /aceptarcasa
}

// ─────────────── 💾 BASE DE DATOS (JSON) ───────────────
// La base de datos queda SIEMPRE al lado de este archivo (no depende desde qué carpeta arranques el bot),
// así al actualizar index_v3_2.js la economía no se reinicia.
const BASE_DIR = path.dirname(fileURLToPath(import.meta.url))
const DB_DIR = process.env.DB_DIR || path.join(BASE_DIR, 'database')
const DB_FILE = path.join(DB_DIR, 'economy.json')
const DB_BAK = `${DB_FILE}.bak`
fs.mkdirSync(DB_DIR, { recursive: true })

// Migración: si acá no hay datos, busca la economía vieja en los lugares habituales y copia la más reciente
if (!fs.existsSync(DB_FILE)) {
  const candidates = [
    path.resolve('./database/economy.json'),
    path.resolve(BASE_DIR, '..', 'database', 'economy.json'),
    path.resolve(BASE_DIR, '..', '..', 'database', 'economy.json'),
    path.resolve(BASE_DIR, 'economy.json'),
    path.resolve(process.env.HOME || '/', 'bot', 'database', 'economy.json'),
    path.resolve(process.env.HOME || '/', 'database', 'economy.json')
  ].filter((f, i, arr) => f !== DB_FILE && arr.indexOf(f) === i && fs.existsSync(f))
  candidates.sort((x, y) => fs.statSync(y).mtimeMs - fs.statSync(x).mtimeMs)
  if (candidates[0]) {
    try {
      fs.copyFileSync(candidates[0], DB_FILE)
      console.log(`♻️ Migré la economía desde ${candidates[0]}`)
    } catch {}
  }
}

const readJSON = (f) => JSON.parse(fs.readFileSync(f, 'utf-8'))
let db = { groups: {}, aliases: {}, offGroups: {} }
let dbLoaded = false
for (const f of [DB_FILE, DB_BAK]) {
  if (!fs.existsSync(f)) continue
  try {
    db = readJSON(f)
    dbLoaded = true
    if (f === DB_BAK) console.warn('♻️ economy.json estaba dañado: restauré la economía desde el backup (economy.json.bak).')
    break
  } catch (e) {
    console.error(`⚠️ ${path.basename(f)} estaba dañado:`, e.message)
    try { fs.copyFileSync(f, `${f}.corrupt.${Date.now()}`) } catch {}
  }
}
// Backup diario (se guardan los últimos 7 días) en ./database/backups
try {
  if (dbLoaded) {
    const bdir = path.join(DB_DIR, 'backups')
    fs.mkdirSync(bdir, { recursive: true })
    const day = new Date().toISOString().slice(0, 10)
    const target = path.join(bdir, `economy-${day}.json`)
    if (!fs.existsSync(target)) fs.copyFileSync(DB_FILE, target)
    const old = fs.readdirSync(bdir).filter((x) => /^economy-\d{4}-\d{2}-\d{2}\.json$/.test(x)).sort()
    for (const x of old.slice(0, Math.max(0, old.length - 7))) fs.rmSync(path.join(bdir, x), { force: true })
  }
} catch {}
console.log(`💾 Economía: ${DB_FILE} (${dbLoaded ? Object.keys(db.groups || {}).length + ' grupo(s) cargado(s)' : 'base NUEVA, no encontré datos anteriores'})`)
db.groups ??= {} // grupo/server -> { users: {} } (economía y estado 100% independientes por grupo)
db.aliases ??= {}
db.offGroups ??= {}
db.disabledBotsByGroup ??= {} // grupo -> [números de bots desactivados en ese grupo]
db.owners ??= [] // dueños guardados la primera vez que se arrancó
let lastBak = 0
const saveDB = () => {
  const tmp = `${DB_FILE}.tmp`
  // copia de seguridad rotativa cada 5 min (por si el archivo se daña o se pisa)
  if (Date.now() - lastBak > 5 * 60 * 1000 && fs.existsSync(DB_FILE)) {
    try { fs.copyFileSync(DB_FILE, DB_BAK); lastBak = Date.now() } catch {}
  }
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2))
  fs.renameSync(tmp, DB_FILE)
}

// Estados en memoria aislados por grupo: clave = `${scopeKey(jid)}|${userJid}`
const crews = new Map() // `${jid}|${líder}` -> Set de amigos que aceptaron ir con él
const crewLeader = new Map() // `${jid}|${miembro}` -> líder de la banda actual
const invites = new Map() // `${jid}|${amigo}` -> invitación pendiente de /ircf
const policeFights = new Map() // `${jid}|${jugador}` -> pelea con la policía en curso

const messageStore = new Map()
const rememberMessage = (id, msg) => {
  if (!id || !msg) return
  messageStore.set(id, msg)
  if (messageStore.size > 2000) messageStore.delete(messageStore.keys().next().value)
}

const createRetryCache = () => {
  const map = new Map()
  return {
    get: (k) => map.get(k),
    set: (k, v) => {
      map.set(k, v)
      if (map.size > 2000) map.delete(map.keys().next().value)
    },
    del: (k) => map.delete(k),
    flushAll: () => map.clear()
  }
}

// Normaliza JIDs y unifica @lid con @s.whatsapp.net para que todos los comandos usen la misma cuenta
const normJid = (j) => {
  if (!j || typeof j !== 'string') return ''
  try {
    return jidNormalizedUser(j)
  } catch {
    return j.replace(/:\d+@/, '@')
  }
}

const scopeKey = (groupJid) => (groupJid && groupJid.endsWith('@g.us') ? groupJid : normJid(groupJid) || 'dm')
const scopedKey = (groupJid, userId) => `${scopeKey(groupJid)}|${resolveUserJid(userId)}`
const getGroupUsers = (groupJid) => {
  const sk = scopeKey(groupJid)
  db.groups ??= {}
  db.groups[sk] ??= { users: {} }
  db.groups[sk].users ??= {}
  return db.groups[sk].users
}

const jidKey = (j) => {
  const n = normJid(j)
  return n ? n.split('@')[0].split(':')[0] : ''
}

const resolveUserJid = (raw) => {
  const j = normJid(raw)
  if (!j) return ''
  // Si el @lid ya está vinculado, usa siempre el número real como cuenta
  if (db.aliases?.[j]) return normJid(db.aliases[j])
  return j
}

const linkJid = (lidRaw, pnRaw) => {
  const a = normJid(lidRaw)
  const b = normJid(pnRaw)
  if (!a || !b || a === b) return
  const lid = a.endsWith('@lid') ? a : b.endsWith('@lid') ? b : null
  const pn = a.endsWith('@s.whatsapp.net') ? a : b.endsWith('@s.whatsapp.net') ? b : null
  if (!lid || !pn) return

  let changed = false
  if (db.aliases[lid] !== pn) {
    db.aliases[lid] = pn
    changed = true
  }

  // Fusiona cuentas @lid -> @s.whatsapp.net dentro de cada grupo por separado
  for (const gData of Object.values(db.groups || {})) {
    const gUsers = gData?.users
    if (!gUsers || !gUsers[lid]) continue
    const oldU = gUsers[lid]
    const hadAccount = Boolean(gUsers[pn] && Object.keys(gUsers[pn]).length > 0)
    const newU = (gUsers[pn] ??= {})
    if (!hadAccount) {
      newU.money = oldU.money ?? CONFIG.startMoney
    } else {
      newU.money = (newU.money ?? CONFIG.startMoney) + Math.max(0, (oldU.money ?? 0) - CONFIG.startMoney)
    }
    newU.bank = (newU.bank ?? 0) + (oldU.bank ?? 0)
    newU.weapons = [...new Set([...(newU.weapons ?? []), ...(oldU.weapons ?? [])])]
    newU.weapon = newU.weapon ?? oldU.weapon ?? null
    newU.vehicles = [...new Set([...(newU.vehicles ?? []), ...(oldU.vehicles ?? [])])]
    newU.impounded = [...(newU.impounded ?? []), ...(oldU.impounded ?? [])]
    newU.impoundedWeapons = [...(newU.impoundedWeapons ?? []), ...(oldU.impoundedWeapons ?? [])]
    newU.house ??= oldU.house ?? null
    newU.houseOf ??= oldU.houseOf ?? null
    delete gUsers[lid]
    changed = true
  }

  // Migra invitaciones, bandas o peleas activas dentro de cada grupo
  const allScopes = new Set([
    ...Object.keys(db.groups || {}),
    ...[...invites.keys(), ...crews.keys(), ...crewLeader.keys(), ...policeFights.keys()].map((k) => k.split('|')[0])
  ])
  for (const sk of allScopes) {
    const kLid = `${sk}|${lid}`
    const kPn = `${sk}|${pn}`
    if (invites.has(kLid)) {
      const inv = invites.get(kLid)
      invites.delete(kLid)
      if (!invites.has(kPn)) invites.set(kPn, inv)
    }
    if (crews.has(kLid)) {
      const set = crews.get(kLid)
      crews.delete(kLid)
      crews.set(kPn, set)
    }
    if (crewLeader.has(kLid)) {
      const ld = crewLeader.get(kLid)
      crewLeader.delete(kLid)
      crewLeader.set(kPn, ld === lid ? pn : ld)
    }
    if (policeFights.has(kLid)) {
      const f = policeFights.get(kLid)
      policeFights.delete(kLid)
      policeFights.set(kPn, f)
      if (f.leader === lid) f.leader = pn
      f.members = f.members.map((x) => (x === lid ? pn : x))
    }
  }
  for (const inv of invites.values()) {
    if (inv.leader === lid) inv.leader = pn
  }
  for (const set of crews.values()) {
    if (set.has(lid)) {
      set.delete(lid)
      set.add(pn)
    }
  }
  for (const [mKey, ld] of crewLeader.entries()) {
    if (ld === lid) crewLeader.set(mKey, pn)
  }

  if (changed) saveDB()
}

const linkParticipant = (p) => {
  const vals = Object.values(p || {}).filter((v) => typeof v === 'string' && v.includes('@'))
  const lid = vals.find((v) => v.endsWith('@lid'))
  const pn = vals.find((v) => v.endsWith('@s.whatsapp.net'))
  if (lid && pn) linkJid(lid, pn)
}

const participantJid = (p) => {
  const pn = Object.values(p || {}).find((v) => typeof v === 'string' && v.endsWith('@s.whatsapp.net'))
  return resolveUserJid(pn || p?.id)
}

const groupCache = new Map()
const GROUP_TTL = 5 * 60 * 1000
const metaInflight = new Map() // grupo -> consulta en curso (así no se piden 20 veces lo mismo)
const metaFailAt = new Map() // grupo -> cuándo falló la última consulta
const getGroupMeta = async (sock, jid, force = false, maxWaitMs = 0) => {
  if (!jid?.endsWith('@g.us')) return null
  const c = groupCache.get(jid)
  if (c && !force && Date.now() - c.at < GROUP_TTL) return c.meta
  // Si hace poco falló (límite de WhatsApp / sin red), no insisto: sigo con lo que tenga en vez de trabar el bot
  if (!force && Date.now() - (metaFailAt.get(jid) || 0) < 60 * 1000) return c?.meta ?? null
  let p = metaInflight.get(jid)
  if (!p) {
    p = (async () => {
      try {
        const meta = await withTimeout(sock.groupMetadata(jid), 8000, null)
        if (!meta) throw new Error('timeout')
        groupCache.set(jid, { at: Date.now(), meta })
        for (const part of meta.participants || []) linkParticipant(part)
        return meta
      } catch {
        metaFailAt.set(jid, Date.now())
        return c?.meta ?? null
      } finally {
        metaInflight.delete(jid)
      }
    })()
    metaInflight.set(jid, p)
  }
  // Tengo datos viejos: los uso ya y se actualizan en segundo plano (el bot NO espera a WhatsApp)
  if (c && !force) return c.meta
  if (maxWaitMs > 0) return withTimeout(p, maxWaitMs, c?.meta ?? null)
  return p
}

const syncGroupParticipants = (sock, jid) => getGroupMeta(sock, jid)

// Verifica si un bot específico realmente pertenece al grupo
const findBotParticipant = (meta, botNum, bSock) => {
  if (!meta?.participants) return null
  const sockId = normJid(bSock?.user?.id)
  const sockLid = normJid(bSock?.user?.lid)
  for (const p of meta.participants) {
    const vals = Object.values(p || {})
      .filter((v) => typeof v === 'string' && v.includes('@'))
      .map(normJid)
    if (sockId && vals.includes(sockId)) return p
    if (sockLid && vals.includes(sockLid)) return p
    const pCanon = participantJid(p)
    if (pCanon && samePhone(jidKey(pCanon), botNum)) return p
  }
  return null
}

const isBotInGroup = (meta, botNum, bSock) => {
  if (!meta?.participants) return true
  return Boolean(findBotParticipant(meta, botNum, bSock))
}

const canBotSendInGroup = (meta, botNum, bSock) => {
  if (!meta) return true
  const p = findBotParticipant(meta, botNum, bSock)
  // Si no lo encuentro en la lista (cambia lid/número, 54 vs 549) pero el mensaje le llegó, igual está en el grupo
  if (!p) return !meta.announce
  if (!meta.announce) return true
  return p.admin === 'admin' || p.admin === 'superadmin'
}

const ensureLinked = async (sock, groupJid, rawIds) => {
  const pending = [...new Set(rawIds.map(normJid).filter((j) => j.endsWith('@lid') && !db.aliases[j]))]
  if (!pending.length) return
  const socketsToCheck = [sock, ...openSockets.values()].filter(Boolean)
  for (const lid of pending) {
    for (const s of socketsToCheck) {
      if (s?.user?.lid && normJid(s.user.lid) === lid && s?.user?.id) {
        linkJid(lid, s.user.id)
        break
      }
    }
    if (db.aliases[lid]) continue
    for (const s of socketsToCheck) {
      try {
        const pn = await s?.signalRepository?.lidMapping?.getPNForLID?.(lid)
        if (pn) {
          linkJid(lid, pn)
          break
        }
      } catch {}
    }
  }
  if (groupJid?.endsWith('@g.us') && pending.some((l) => !db.aliases[l])) {
    const c = groupCache.get(groupJid)
    if (!c || Date.now() - c.at > 30 * 1000) getGroupMeta(sock, groupJid, true).catch(() => {})
  }
}

const getUser = (groupJid, id) => {
  const usersMap = getGroupUsers(groupJid)
  const canon = resolveUserJid(id)
  const u = (usersMap[canon] ??= {})
  u.money ??= CONFIG.startMoney
  u.bank ??= 0
  // limpia datos viejos del sistema de vida que quedaron guardados
  delete u.hp
  delete u.maxHp
  u.lastWork ??= 0
  u.lastCrime ??= 0
  u.lastRob ??= 0
  u.lastHeist ??= 0
  u.wanted ??= 0
  u.wantedUntil ??= 0
  u.escapedBefore ??= false
  u.weapons ??= []
  u.weapon ??= null
  u.vehicles ??= []
  u.loc ??= 'casa'
  u.arriveAt ??= 0
  u.travelVeh ??= null
  u.jail ??= null
  u.impounded ??= []
  u.impoundedWeapons ??= []
  u.house ??= null
  u.houseOf ??= null
  u.energy ??= 0
  u.energyAt ??= Date.now()
  u.picks ??= 0
  u.cuffed ??= false
  u.sleepDay ??= ''
  u.sleepUses ??= 0
  u.lastDaily ??= 0
  u.streak ??= 0
  return u
}

const getWanted = (u) => {
  if ((u.wanted || 0) > 0 && u.wantedUntil && Date.now() >= u.wantedUntil) {
    u.wanted = 0
    u.wantedUntil = 0
  }
  return u.wanted || 0
}

const addWanted = (u, stars = 1) => {
  const cur = getWanted(u)
  u.wanted = clamp(cur + stars, 0, 5)
  u.wantedUntil = Date.now() + CONFIG.wantedDuration
  return u.wanted
}

const clearWanted = (u) => {
  u.wanted = 0
  u.wantedUntil = 0
  u.lastHeist = 0
}

// ─────────────── 🛠️ UTILIDADES ───────────────
const rand = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)]
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const fmt = (n) => `${CONFIG.currency} ${Number(n).toLocaleString('es-AR')}`
const tag = (jid) => '@' + jid.split('@')[0].split(':')[0]
const ask = (q) =>
  new Promise((res) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
    rl.question(q, (a) => {
      rl.close()
      res(a)
    })
  })
const timeLeft = (ms) => {
  const s = Math.ceil(ms / 1000)
  const m = Math.floor(s / 60)
  return m > 0 ? `${m}m ${s % 60}s` : `${s}s`
}

const box = (title, lines) =>
  `╭━━━❰ *${title}* ❱━━━╮\n${lines.map((l) => `┃ ${l}`).join('\n')}\n╰━━━━━━━━━━━━━━━━━━╯`

const getText = (c) =>
  c.conversation ||
  c.extendedTextMessage?.text ||
  c.imageMessage?.caption ||
  c.videoMessage?.caption ||
  c.documentWithCaptionMessage?.message?.documentMessage?.caption ||
  c.documentMessage?.caption ||
  ''

const getCtx = (c) => {
  for (const k of Object.keys(c)) if (c[k]?.contextInfo) return c[k].contextInfo
  return {}
}

const streamToBuffer = async (stream) => {
  const chunks = []
  for await (const ch of stream) chunks.push(ch)
  return Buffer.concat(chunks)
}

// ─────────────── 🎞️ FFMPEG (reemplaza a sharp) ───────────────
const run = (cmd, args) =>
  new Promise((res, rej) =>
    execFile(cmd, args, (err, stdout, stderr) =>
      err ? rej(new Error(stderr || err.message)) : res(stdout)
    )
  )
const tmpPath = (ext) => path.join(os.tmpdir(), `bot_${Date.now()}_${rand(1000, 9999)}.${ext}`)
const cleanup = (...files) =>
  files.forEach((f) => {
    try {
      fs.unlinkSync(f)
    } catch {}
  })

const imageSize = async (buf) => {
  const f = tmpPath('img')
  fs.writeFileSync(f, buf)
  try {
    const out = await run('ffprobe', [
      '-v', 'error',
      '-select_streams', 'v:0',
      '-show_entries', 'stream=width,height',
      '-of', 'csv=p=0',
      f
    ])
    const [width, height] = out.trim().split(',')
    return { width, height }
  } catch {
    return { width: '?', height: '?' }
  } finally {
    cleanup(f)
  }
}

const imageToSticker = async (buf, size) => {
  const i = tmpPath('img')
  const o = tmpPath('webp')
  fs.writeFileSync(i, buf)
  try {
    await run('ffmpeg', [
      '-y', '-i', i,
      '-vf', `scale=${size}:${size}:force_original_aspect_ratio=decrease,format=rgba,pad=${size}:${size}:-1:-1:color=0x00000000`,
      '-c:v', 'libwebp',
      '-lossless', '0',
      '-q:v', '70',
      '-frames:v', '1',
      '-an',
      o
    ])
    return fs.readFileSync(o)
  } finally {
    cleanup(i, o)
  }
}

const webpToPng = async (buf) => {
  const i = tmpPath('webp')
  const o = tmpPath('png')
  fs.writeFileSync(i, buf)
  try {
    await run('ffmpeg', ['-y', '-i', i, '-frames:v', '1', o])
    return fs.readFileSync(o)
  } finally {
    cleanup(i, o)
  }
}

const findMedia = (content, kinds) => {
  const sources = [content]
  const q = getCtx(content).quotedMessage
  if (q) sources.push(normalizeMessageContent(q))
  for (const src of sources) {
    for (const kind of kinds) {
      const key = `${kind}Message`
      if (src?.[key]) return { node: src[key], kind }
    }
  }
  return null
}

const parseAmount = (arg, balance) => {
  if (!arg) return NaN
  if (['all', 'todo', 'todos'].includes(arg.toLowerCase())) return balance
  return parseInt(arg.replace(/[^\d]/g, ''), 10)
}

// ─────────────── 🌐 APIS PÚBLICAS (sin clave) ───────────────
const fetchJson = async (url, { timeout = 8000 } = {}) => {
  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort(), timeout)
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { 'User-Agent': 'MiBotWhatsApp/1.0 (bot de WhatsApp)', Accept: 'application/json' }
    })
    if (!res.ok) {
      const err = new Error(`HTTP ${res.status}`)
      err.status = res.status
      throw err
    }
    return await res.json()
  } finally {
    clearTimeout(t)
  }
}

const apiCooldown = new Map()
const apiLimited = (id, ms = 3000) => {
  const now = Date.now()
  if (now - (apiCooldown.get(id) || 0) < ms) return true
  apiCooldown.set(id, now)
  return false
}

const COIN_IDS = {
  btc: 'bitcoin',
  eth: 'ethereum',
  sol: 'solana',
  doge: 'dogecoin',
  usdt: 'tether',
  bnb: 'binancecoin',
  xrp: 'ripple',
  ada: 'cardano',
  ltc: 'litecoin',
  trx: 'tron'
}

const POKE_TYPES_ES = {
  normal: 'Normal',
  fire: 'Fuego',
  water: 'Agua',
  electric: 'Eléctrico',
  grass: 'Planta',
  ice: 'Hielo',
  fighting: 'Lucha',
  poison: 'Veneno',
  ground: 'Tierra',
  flying: 'Volador',
  psychic: 'Psíquico',
  bug: 'Bicho',
  rock: 'Roca',
  ghost: 'Fantasma',
  dragon: 'Dragón',
  dark: 'Siniestro',
  steel: 'Acero',
  fairy: 'Hada'
}

const translateTextQuick = async (text, targetLang = 'es') => {
  try {
    const d = await fetchJson(
      `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text.slice(0, 450))}&langpair=${encodeURIComponent('Autodetect|' + targetLang)}`
    )
    const out = d?.responseData?.translatedText
    if (out && (!d.responseStatus || Number(d.responseStatus) === 200)) return out
  } catch {}
  return text
}

const cut = (s, n) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s)
const num2 = (n) => Number(n).toLocaleString('es-AR', { maximumFractionDigits: 2 })

// ─────────────── 🔫 ARMAS (ordenadas por precio: el ID es el número que se usa en los comandos) ───────────────
const WEAPONS = [
  ['🪵', 'Palo de escoba', 80, 1],
  ['🔪', 'Cuchillo de cocina', 120, 1],
  ['🗡️', 'Navaja', 150, 1],
  ['🔧', 'Llave inglesa', 200, 1],
  ['🏏', 'Bate de béisbol', 220, 1],
  ['⛓️', 'Cadena de hierro', 250, 1],
  ['🥊', 'Nudillera de metal', 300, 1],
  ['🔫', 'Pistola de aire comprimido', 400, 1],
  ['🔪', 'Machete', 450, 2],
  ['🪓', 'Hacha', 500, 2],
  ['🏑', 'Tonfa policial', 550, 2],
  ['🔫', 'Pistola de bengalas', 600, 2],
  ['🔫', 'Pistola .22', 700, 2],
  ['🔫', 'Revólver .32', 900, 2],
  ['🥷', 'Katana', 900, 2],
  ['⚡', 'Pistola eléctrica (taser)', 1000, 2],
  ['🪚', 'Motosierra', 1100, 2],
  ['🔫', 'Pistola 9mm', 1200, 3],
  ['🔫', 'Revólver .38', 1400, 3],
  ['🔫', 'Pistola .380', 1500, 3],
  ['🔫', 'Pistola .45', 1900, 3],
  ['🎯', 'Pistola de dardos', 2000, 3],
  ['🔫', 'Revólver .357', 2200, 4],
  ['🏹', 'Arco compuesto', 2500, 3],
  ['🔫', 'Escopeta recortada', 2500, 4],
  ['🔫', 'Pistola táctica', 2800, 4],
  ['🔫', 'Escopeta de caño doble', 3000, 4],
  ['✨', 'Pistola dorada', 3000, 4],
  ['🏹', 'Ballesta', 3500, 4],
  ['🔫', 'Escopeta de corredera', 3800, 5],
  ['🔫', 'Mini subfusil', 4000, 4],
  ['🔫', 'Pistola magnum .50', 4500, 5],
  ['🔫', 'Subfusil compacto', 5500, 5],
  ['🔫', 'Escopeta de combate', 5500, 5],
  ['🔫', 'Subfusil 9mm', 6500, 5],
  ['🔫', 'Escopeta semiautomática', 6500, 6],
  ['🔫', 'Pistola ametralladora', 7000, 5],
  ['🔫', 'Carabina', 7500, 5],
  ['🔫', 'Subfusil táctico', 8000, 6],
  ['🔫', 'Escopeta de asalto', 8000, 6],
  ['🎯', 'Rifle de caza', 9000, 5],
  ['🔫', 'Subfusil silenciado', 9500, 6],
  ['🔫', 'Subfusil pesado', 11000, 6],
  ['🔫', 'Rifle de asalto clásico', 12000, 6],
  ['🔫', 'Rifle de asalto AK', 14000, 7],
  ['🎯', 'Rifle de cerrojo', 15000, 6],
  ['🔫', 'Rifle de asalto M4', 16000, 7],
  ['🔫', 'Rifle de asalto bullpup', 18000, 7],
  ['🔫', 'Rifle de asalto táctico', 20000, 8],
  ['🔫', 'Rifle de batalla', 22000, 8],
  ['🎯', 'Rifle de precisión', 24000, 7],
  ['🔫', 'Rifle de asalto élite', 28000, 8],
  ['🎯', 'Francotirador semiautomático', 30000, 8],
  ['✨', 'Rifle dorado', 35000, 8],
  ['🔫', 'Ametralladora ligera', 40000, 8],
  ['🎯', 'Francotirador antimaterial', 45000, 9],
  ['🔫', 'Ametralladora pesada', 55000, 9],
  ['🎯', 'Francotirador élite', 60000, 9],
  ['🔥', 'Lanzallamas', 65000, 9],
  ['💥', 'Lanzagranadas', 70000, 9],
  ['🔫', 'Pistola láser', 75000, 9],
  ['🔫', 'Minigun', 80000, 10],
  ['🚀', 'Lanzacohetes', 90000, 10],
  ['🛸', 'Rifle láser', 100000, 10],
  ['🛸', 'Cañón de riel', 150000, 10]
]
  .sort((a, b) => a[2] - b[2])
  .map(([emoji, name, price, power], i) => ({ id: i + 1, emoji, name, price, power }))

;[
  ['🔨', 'Martillo', 260, 1],
  ['🪃', 'Bumerán de acero', 350, 1],
  ['🔫', 'Pistola 10mm', 2100, 3],
  ['🔫', 'Revólver .44', 3200, 4],
  ['🔫', 'Escopeta calibre 12', 4800, 5],
  ['🔫', 'Subfusil compacto .45', 6000, 5],
  ['🔫', 'Rifle de asalto camuflado', 19000, 7],
  ['🎯', 'Francotirador táctico', 26000, 8],
  ['🔥', 'Escopeta incendiaria', 48000, 9],
  ['✨', 'Pistola de oro macizo', 50000, 8],
  ['⚡', 'Rifle de plasma', 120000, 10],
  ['👑', 'Arma del jefe final', 200000, 10]
]
  .sort((a, b) => a[2] - b[2])
  .forEach(([emoji, name, price, power]) => WEAPONS.push({ id: WEAPONS.length + 1, emoji, name, price, power }))
const WEAPON_BY_ID = new Map(WEAPONS.map((w) => [w.id, w]))

// ─────────────── 🚗 VEHÍCULOS (ordenados por precio) ───────────────
const VEHICLES = [
  ['🚲', 'Bicicleta', 300, 1.1],
  ['🛴', 'Scooter eléctrico', 800, 1.25],
  ['🛵', 'Ciclomotor', 1500, 1.4],
  ['🏍️', 'Moto 125', 3000, 1.65],
  ['🚗', 'Sedán usado', 6000, 1.9],
  ['🚙', 'Hatchback', 8000, 2.2],
  ['🏍️', 'Moto deportiva', 9000, 2.7],
  ['🚐', 'Furgoneta', 10000, 2.4],
  ['🛻', 'Pickup', 12000, 2.8],
  ['🚙', 'SUV', 18000, 3.4],
  ['🚓', 'Muscle car', 30000, 4.5],
  ['🏎️', 'Deportivo', 35000, 5.0],
  ['🚤', 'Lancha rápida', 60000, 5.2],
  ['🏎️', 'Superdeportivo', 80000, 6.8],
  ['✈️', 'Avioneta', 120000, 8.0],
  ['🚁', 'Helicóptero', 150000, 9.0]
]
  .sort((a, b) => a[2] - b[2])
  .map(([emoji, name, price, speed], i) => ({ id: i + 1, emoji, name, price, speed }))

;[
  ['🚗', 'Fitito 600 modificado', 7500, 2.1],
  ['🚗', 'Fiat 147', 1200, 1.3],
  ['🚗', 'Renault 12', 2200, 1.5],
  ['🚗', 'Volkswagen Gol', 4200, 1.75],
  ['🚗', 'Peugeot 206', 5500, 1.85],
  ['🚗', 'Chevrolet Corsa', 6800, 2.0],
  ['🚗', 'Ford Falcon', 9500, 2.5],
  ['🚗', 'Honda Civic', 11500, 2.75],
  ['🚙', 'Toyota Hilux', 15000, 3.1],
  ['🚗', 'Volkswagen Bora 1.8T', 16500, 3.3],
  ['🚗', 'Audi A3', 22000, 3.8],
  ['🚙', 'Jeep Wrangler', 25000, 4.0],
  ['🏎️', 'BMW M3', 32000, 4.8],
  ['🏎️', 'Ford Mustang GT', 38000, 5.2],
  ['🏎️', 'Chevrolet Camaro SS', 42000, 5.5],
  ['🏎️', 'Nissan GT-R R35', 50000, 6.0],
  ['🚐', 'Camioneta Blindada', 58000, 4.9],
  ['🏎️', 'Porsche 911 Carrera', 68000, 6.5],
  ['🏎️', 'Ferrari F8 Tributo', 95000, 7.4],
  ['🏎️', 'Lamborghini Huracán', 115000, 7.9],
  ['🏎️', 'McLaren 720S', 140000, 8.4],
  ['🏎️', 'Bugatti Chiron', 185000, 9.3],
  ['🏎️', 'Koenigsegg Jesko', 230000, 9.8],
  ['🛩️', 'Jet Privado', 300000, 10.5]
].forEach(([emoji, name, price, speed]) =>
  VEHICLES.push({ id: VEHICLES.length + 1, emoji, name, price, speed })
)
const VEHICLES_CATALOG = [...VEHICLES].sort((a, b) => a.price - b.price)
const VEHICLE_BY_ID = new Map(VEHICLES.map((v) => [v.id, v]))

// ─────────────── 🦹 ROBOS (el número es la posición en la lista) ───────────────
const ROBBERIES = [
  ['🏪', 'Kiosco de barrio', 'Kiosco "El Pibe" · Barrio Norte', 1, 80, 250, 70, false],
  ['🏧', 'Cajero automático', 'Cajero de Av. Libertad 120', 1, 150, 400, 66, false],
  ['⛽', 'Estación de servicio', 'Estación PetroMax · Ruta 9', 2, 250, 600, 62, false],
  ['🍕', 'Pizzería', 'Pizzería Don Gino · Centro', 2, 300, 700, 60, false],
  ['💊', 'Farmacia', 'Farmacia San Martín · Plaza Mayor', 2, 350, 800, 58, false],
  ['🛒', 'Supermercado', 'Súper Todo · Plaza Sur', 3, 600, 1300, 55, false],
  ['👟', 'Tienda de zapatillas', 'Sneakers Zone · Shopping Plaza', 3, 700, 1500, 54, false],
  ['📱', 'Tienda de celulares', 'Cel Center · Galería Central', 3, 900, 1800, 52, false],
  ['🎰', 'Casino clandestino', 'Casino Las Palmas · Calle 12', 4, 1500, 3000, 50, false],
  ['🏦', 'Banco de barrio', 'Banco del Pueblo · Sucursal 3', 4, 2000, 4000, 48, false],
  ['💎', 'Joyería', 'Joyería Brillante · Av. del Sol', 4, 2500, 5000, 46, true],
  ['💱', 'Casa de cambio', 'Cambio Express · Microcentro', 5, 3000, 6000, 45, false],
  ['🚚', 'Camión blindado', 'Ruta 7 · Km 40', 5, 3500, 7000, 44, true],
  ['🖼️', 'Museo de arte', 'Museo Nacional de Arte · Av. Cultura', 5, 4000, 8000, 42, false],
  ['🏟️', 'Estadio (boleterías)', 'Estadio Monumental · Puerta 4', 6, 6000, 11000, 40, false],
  ['🏦', 'Banco central', 'Banco Central · Plaza de la Nación', 6, 6000, 12000, 40, true],
  ['✈️', 'Carga del aeropuerto', 'Aeropuerto Internacional · Hangar 3', 6, 7000, 14000, 38, true],
  ['🏭', 'Fábrica de electrónica', 'TechCorp · Parque Industrial', 6, 8000, 15000, 38, true],
  ['🚢', 'Puerto de contenedores', 'Puerto Viejo · Muelle 5', 7, 10000, 20000, 36, true],
  ['💰', 'Casa de la moneda', 'Casa de Moneda · Calle del Tesoro 1', 7, 15000, 28000, 34, true],
  ['🏢', 'Torre de oficinas', 'Torre Ejecutiva · Piso 40', 7, 12000, 24000, 34, false],
  ['🛢️', 'Refinería de petróleo', 'Refinería Costa Azul · Zona Norte', 8, 20000, 38000, 30, true],
  ['🏰', 'Mansión del magnate', 'Mansión Valdés · Colinas Altas', 8, 25000, 45000, 28, true],
  ['🚆', 'Tren de oro', 'Estación Central · Vía 9', 9, 35000, 70000, 26, true],
  ['🏛️', 'Bóveda de la reserva', 'Reserva Federal · Subsuelo B', 9, 40000, 80000, 25, true],
  ['💈', 'Peluquería', 'Peluquería Estilo · Barrio Sur', 1, 100, 300, 68, false],
  ['📚', 'Librería', 'Librería Página Uno · Centro', 1, 120, 350, 67, false],
  ['🥩', 'Carnicería', 'Carnicería La Vaquita · Mercado', 2, 280, 650, 60, false],
  ['🍔', 'Hamburguesería', 'Burger Bros · Av. Belgrano', 2, 300, 650, 61, false],
  ['🎮', 'Tienda de videojuegos', 'GameZone · Galería Central', 3, 800, 1600, 53, false],
  ['🎡', 'Parque de diversiones', 'Parque Fantasía · Entrada principal', 4, 1800, 3500, 49, false],
  ['🎤', 'Recital (boletería)', 'Arena Rock · Boletería', 5, 4500, 8500, 43, false],
  ['🛍️', 'Centro comercial', 'Mega Mall · Planta baja', 5, 5000, 9000, 43, false],
  ['🚗', 'Concesionario de autos', 'AutoMax · Ruta 3', 5, 5000, 9500, 43, true],
  ['📺', 'Canal de televisión', 'Canal 9 TV · Estudio central', 6, 7500, 14000, 38, false],
  ['🏨', 'Hotel de lujo', 'Hotel Gran Palace · Costanera', 6, 7000, 13000, 39, false],
  ['🧪', 'Laboratorio', 'Laboratorios Nova · Parque Científico', 6, 8000, 16000, 37, true],
  ['🏥', 'Clínica privada', 'Clínica Santa Rosa · Administración', 7, 11000, 22000, 35, true],
  ['🛰️', 'Centro de datos', 'DataCenter Orión · Zona Franca', 8, 22000, 42000, 29, true],
  ['🛥️', 'Yate de millonario', 'Marina Dorada · Muelle VIP', 8, 24000, 46000, 29, true],
  ['🚛', 'Convoy de oro', 'Ruta 1 · Km 120', 9, 45000, 90000, 24, true],
  ['🚀', 'Base espacial', 'Centro Espacial Austral · Hangar 1', 10, 70000, 130000, 20, true],
  ['🍦', 'Heladería', 'Heladería Polo Norte · Costanera', 1, 90, 260, 69, false],
  ['🧺', 'Lavandería', 'Lavandería Burbujas · Barrio Oeste', 1, 100, 280, 68, false],
  ['🥖', 'Panadería', 'Panadería La Espiga · Barrio Centro', 1, 90, 270, 69, false],
  ['☕', 'Cafetería', 'Café Aroma · Peatonal', 1, 110, 320, 67, false],
  ['🍺', 'Bar', 'Bar El Tigre · Calle 9', 2, 260, 620, 61, false],
  ['🏋️', 'Gimnasio', 'Gym Titan · Av. San Juan', 2, 280, 640, 60, false],
  ['🎬', 'Cine', 'Cine Estrella · Shopping Plaza', 2, 320, 720, 59, false],
  ['🧸', 'Juguetería', 'Juguetería Mundo Feliz · Centro', 2, 300, 700, 60, false],
  ['🍷', 'Vinoteca', 'Vinoteca Malbec · Barrio Sur', 3, 650, 1400, 55, false],
  ['💻', 'Tienda de computación', 'Compu Mundo · Galería Central', 3, 850, 1700, 53, false],
  ['🔧', 'Taller mecánico', 'Taller Don Roque · Ruta 5', 3, 700, 1500, 54, true],
  ['🎲', 'Bingo', 'Bingo Gran Premio · Calle 20', 4, 1700, 3400, 49, false],
  ['🏍️', 'Concesionario de motos', 'MotoWorld · Av. Circunvalación', 4, 2200, 4400, 47, true],
  ['⌚', 'Relojería de lujo', 'Relojería Suiza · Av. del Sol', 4, 2600, 5200, 46, false],
  ['🏦', 'Cooperativa financiera', 'Cooperativa Unión · Sucursal Centro', 5, 3200, 6200, 45, false],
  ['🎨', 'Galería de arte', 'Galería Vanguardia · Barrio Arte', 5, 4200, 8200, 43, false],
  ['🏇', 'Hipódromo', 'Hipódromo Central · Boletería', 5, 4600, 8800, 43, false],
  ['🛳️', 'Crucero con casino', 'Crucero Atlántida · Muelle 2', 5, 4800, 9000, 42, true],
  ['🏗️', 'Constructora', 'Constructora Titán · Obra Norte', 6, 6500, 12500, 40, true],
  ['🛩️', 'Aeroclub', 'Aeroclub Cóndor · Pista 2', 6, 7200, 13500, 38, true],
  ['💼', 'Bolsa de comercio', 'Bolsa de Comercio · Piso 3', 6, 8500, 16000, 37, false],
  ['⛏️', 'Mina de oro', 'Mina Cerro Dorado · Ruta 40', 7, 13000, 25000, 34, true],
  ['🎰', 'Casino de lujo', 'Casino Royal Plaza · Salón VIP', 7, 14000, 27000, 33, false],
  ['🧬', 'Biotecnológica', 'BioGen · Parque Científico', 7, 12500, 24500, 34, true],
  ['⚡', 'Central eléctrica', 'Central Hidroeléctrica · Dique Norte', 8, 21000, 40000, 30, true],
  ['🚇', 'Recaudación del subte', 'Subte Línea A · Cochera central', 8, 23000, 43000, 29, true],
  ['💳', 'Sede de tarjetas de crédito', 'CardCorp · Torre Financiera', 8, 26000, 48000, 28, false],
  ['💎', 'Bóveda de diamantes', 'Diamond Vault · Distrito Joyero', 9, 38000, 75000, 25, true],
  ['🛡️', 'Convoy militar', 'Base Militar · Ruta 2 · Km 15', 9, 42000, 85000, 24, true],
  ['🌐', 'Servidor de criptomonedas', 'CryptoVault · Sótano 5', 9, 48000, 95000, 23, false],
  ['🏝️', 'Isla privada del magnate', 'Isla Esmeralda · Puerto privado', 10, 75000, 140000, 20, true],
  ['🛸', 'Nave espacial varada', 'Área 51 · Hangar secreto', 10, 90000, 160000, 18, true]
].map(([emoji, name, place, minPower, min, max, chance, veh], i) => ({
  id: i + 1,
  emoji,
  name,
  place,
  minPower,
  min,
  max,
  chance,
  veh,
  // distancia en km: los robos grandes quedan más lejos (2.5–5 km los fáciles, ~15–17 km los últimos)
  dist: Math.round((1 + minPower * 1.4 + ((((i + 1) * 37) % 10) / 4)) * 10) / 10
}))

// Busca por nombre dentro de una lista con {id,name}. Prefiere coincidencia exacta; ignora la palabra 'banco'
const findByName = (list, words) => {
  const ws = words.filter((w) => !['banco', 'bank'].includes(String(w).toLowerCase())).map(normTxt).filter(Boolean)
  if (!ws.length) return []
  const exact = list.filter((x) => normTxt(x.name) === ws.join(' '))
  if (exact.length === 1) return exact
  return list.filter((x) => ws.every((w) => normTxt(x.name).includes(w)))
}
const manyBox = (list, line, hint) =>
  box('🔎 VARIOS RESULTADOS', [
    `Encontré ${list.length} que coinciden:`,
    ...list.slice(0, 10).map(line),
    ...(list.length > 10 ? [`… y ${list.length - 10} más (sé más específico)`] : []),
    '',
    hint
  ])

const parseNum = (s) => parseInt(String(s ?? '').replace(/[^\d]/g, ''), 10)

const hasBankFlag = (arr) => arr.some((a) => ['banco', 'bank'].includes(String(a).toLowerCase()))
const payWith = (u, price, useBank) => {
  const src = useBank ? 'bank' : 'money'
  if (u[src] < price) return false
  u[src] -= price
  return true
}
const noFundsMsg = (u, price, useBank) =>
  `💸 Cuesta ${fmt(price)}, tenés ${fmt(useBank ? u.bank : u.money)} ${useBank ? 'en el banco' : 'en mano'}` +
  (!useBank && u.bank >= price ? '\n💡 Podés pagar con el banco agregando *banco* al comando' : '')

const paginate = (arr, page, per = 10) => {
  const pages = Math.max(1, Math.ceil(arr.length / per))
  const p = Math.min(Math.max(1, page || 1), pages)
  return { items: arr.slice((p - 1) * per, p * per), page: p, pages }
}

const loseWeapon = (u) => {
  const lost = WEAPON_BY_ID.get(u.weapon)
  u.weapons = u.weapons.filter((id) => id !== u.weapon)
  const best = u.weapons.map((id) => WEAPON_BY_ID.get(id)).sort((a, b) => b.power - a.power)[0]
  u.weapon = best ? best.id : null
  return lost
}

const weaponLine = (w) => `#${w.id} ${w.emoji} ${w.name} · ⚡${w.power} · ${fmt(w.price)}`
const vehicleLine = (v) => `#${v.id} ${v.emoji} ${v.name} · ⚡x${v.speed} · ${fmt(v.price)}`

// ─────────────── 🚓 BANDA, VIAJES Y POLICÍA ───────────────
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n))

const heistChance = (r, power, veh, crewSize = 1, wantedStars = 0) => {
  const diff = power - r.minPower
  let c = r.chance + (diff >= 0 ? diff * 3 : diff * 5)
  if (power === 0) c -= 10
  if (veh) {
    const effSpeed = Math.max(0, veh.speed - 0.8)
    c += Math.round(effSpeed * (r.veh ? 2.4 : 1.1))
  } else if (r.veh) c -= 15
  c += Math.min(20, (crewSize - 1) * CONFIG.crewChanceBonus)
  if (wantedStars > 0) c -= wantedStars * CONFIG.wantedPenaltyPerStar
  return clamp(Math.round(c), 5, 90)
}

const clearCrew = (groupJid, leader) => {
  const sk = scopeKey(groupJid)
  const canonLeader = resolveUserJid(leader)
  const lKey = `${sk}|${canonLeader}`
  const members = crews.get(lKey)
  if (members) {
    for (const id of members) {
      const mKey = `${sk}|${resolveUserJid(id)}`
      if (resolveUserJid(crewLeader.get(mKey)) === canonLeader) crewLeader.delete(mKey)
    }
    crews.delete(lKey)
  }
  for (const [invKey, inv] of invites.entries()) {
    if (invKey.startsWith(`${sk}|`) && resolveUserJid(inv.leader) === canonLeader) invites.delete(invKey)
  }
}

const leaveCrew = (groupJid, member) => {
  const sk = scopeKey(groupJid)
  const canonMember = resolveUserJid(member)
  const mKey = `${sk}|${canonMember}`
  const leader = resolveUserJid(crewLeader.get(mKey))
  if (leader) {
    crews.get(`${sk}|${leader}`)?.delete(canonMember)
    crewLeader.delete(mKey)
  }
}

const goHome = (u) => {
  u.loc = 'casa'
  u.arriveAt = 0
  u.travelVeh = null
}

// ─────────────── ⛓️ CÁRCEL Y CORRALÓN ───────────────
const fmtDur = (ms) => {
  const s = Math.max(0, Math.ceil(ms / 1000))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  if (h > 0) return `${h}h ${m}m`
  return m > 0 ? `${m}m ${s % 60}s` : `${s}s`
}

const isJailed = (u) => {
  if (u.jail && u.jail.until <= Date.now()) {
    u.jail = null
    saveDB()
  }
  return !!u.jail
}

const bailNow = (u) =>
  u.jail ? Math.max(0, Math.ceil((u.jail.bail * Math.max(0, u.jail.until - Date.now())) / u.jail.total)) : 0

const sendToJail = (u, r, mild) => {
  let mins = clamp(Math.round((Math.sqrt(r.max) * rand(20, 35)) / 10), CONFIG.jailMinMinutes, CONFIG.jailMaxMinutes)
  if (mild) mins = Math.max(CONFIG.jailMinMinutes, Math.round(mins / 2))
  const reoffend = Boolean(u.escapedBefore)
  if (reoffend) {
    mins = clamp(mins + CONFIG.reoffendJailExtraMinutes, CONFIG.jailMinMinutes, CONFIG.jailMaxMinutes * 2)
  }
  const total = mins * 60 * 1000
  const bail = Math.max(20, Math.round(r.max * CONFIG.bailRate * (mild ? 0.5 : 1) * (reoffend ? 1.5 : 1)))
  u.jail = {
    until: Date.now() + total,
    total,
    bail,
    escapeTried: reoffend,
    noEscape: reoffend
  }
  u.escapedBefore = false
  u.cuffed = false
  clearWanted(u)
  return { total, bail, reoffend }
}

const impoundFee = (v) => Math.max(100, Math.round(v.price * CONFIG.impoundFeeRate))
const impoundFeeWeapon = (w) => Math.max(50, Math.round(w.price * CONFIG.impoundWeaponFeeRate))
const impoundItems = (u) => [
  ...u.impounded.map((id) => ({ t: 'v', id })),
  ...u.impoundedWeapons.map((id) => ({ t: 'w', id }))
]
const impoundInfo = (it) =>
  it.t === 'v'
    ? { obj: VEHICLE_BY_ID.get(it.id), fee: impoundFee(VEHICLE_BY_ID.get(it.id)) }
    : { obj: WEAPON_BY_ID.get(it.id), fee: impoundFeeWeapon(WEAPON_BY_ID.get(it.id)) }

// ─────────────── 🏠 CASA, ENERGÍA E IMPUESTOS ───────────────
const HOUSES = [
  { id: 1, emoji: '⛺', name: 'Casilla de chapa', price: 300, maxEnergy: 50, regen: 12, cap: 5 },
  { id: 2, emoji: '🏚️', name: 'Monoambiente', price: 700, maxEnergy: 70, regen: 16, cap: 5 },
  { id: 3, emoji: '🏢', name: 'Departamento', price: 1300, maxEnergy: 90, regen: 20, cap: 5 },
  { id: 4, emoji: '🏠', name: 'Casa con patio', price: 2000, maxEnergy: 110, regen: 25, cap: 5 },
  { id: 5, emoji: '🏡', name: 'Casa con jardín y pileta', price: 2900, maxEnergy: 140, regen: 30, cap: 5 },
  { id: 6, emoji: '🏘️', name: 'Casona con quincho', price: 6000, maxEnergy: 170, regen: 36, cap: 6 },
  { id: 7, emoji: '🏰', name: 'Mansión', price: 12000, maxEnergy: 210, regen: 44, cap: 8 },
  { id: 8, emoji: '🏯', name: 'Palacio con helipuerto', price: 25000, maxEnergy: 260, regen: 55, cap: 10 }
]
const HOUSE_BY_ID = new Map(HOUSES.map((h) => [h.id, h]))
const SERVICES = {
  luz: { emoji: '💡', name: 'Luz', rate: 0.01, block: true },
  agua: { emoji: '💧', name: 'Agua', rate: 0.006, block: true },
  gas: { emoji: '🔥', name: 'Gas', rate: 0.006, block: false },
  muni: { emoji: '🏛️', name: 'Impuesto municipal', rate: 0.008, block: false }
}
const SVC_KEYS = Object.keys(SERVICES)
const SVC_ALIASES = {
  luz: 'luz', electricidad: 'luz', agua: 'agua', gas: 'gas',
  muni: 'muni', municipal: 'muni', abl: 'muni', tasa: 'muni', impuesto: 'muni'
}
const billAmount = (hd, k) => Math.max(5, Math.round(hd.price * SERVICES[k].rate))
const billTotal = (hd) => SVC_KEYS.reduce((a, k) => a + billAmount(hd, k), 0)
const energyCost = (r) => 6 + r.minPower * 2
const houseInvites = new Map()

const jidOf = (groupJid, u) => {
  const usersMap = getGroupUsers(groupJid)
  return Object.keys(usersMap).find((k) => usersMap[k] === u) || ''
}
const newHouseState = (hd, owner, members = []) => ({
  id: hd.id,
  owner,
  members: [...members],
  nextBill: Date.now() + CONFIG.billPeriod,
  at: Date.now(),
  seg: [],
  shares: {},
  bills: Object.fromEntries(SVC_KEYS.map((k) => [k, { owed: 0, since: null }]))
})
const cutAt = (b) => (b.since == null ? Infinity : b.since + CONFIG.billGrace)
const regenFactor = (h, t) => {
  let f = 1
  for (const k of SVC_KEYS) {
    if (t < cutAt(h.bills[k])) continue
    f = SERVICES[k].block ? 0 : Math.min(f, 0.5)
  }
  return f
}

const houseHost = (groupJid, u) => {
  if (u.house) return u
  if (u.houseOf) {
    const host = getUser(groupJid, u.houseOf)
    if (host.house) return host
  }
  return null
}
const residentsOf = (groupJid, host) => {
  const h = host.house
  h.owner ||= jidOf(groupJid, host)
  h.members ??= []
  return [...new Set([h.owner, ...h.members].filter(Boolean))]
}
const shareOf = (h, id) => SVC_KEYS.reduce((a, k) => a + (h.shares?.[id]?.[k] || 0), 0)

const advanceHouse = (groupJid, host) => {
  const now = Date.now()
  const h = host.house
  const hd = HOUSE_BY_ID.get(h.id)
  h.members ??= []
  h.shares ??= {}
  h.seg ??= []
  h.owner ||= jidOf(groupJid, host)
  for (const k of SVC_KEYS) h.bills[k] ??= { owed: 0, since: null }
  for (const k of SVC_KEYS) {
    const sum = Object.values(h.shares).reduce((a, sh) => a + (sh[k] || 0), 0)
    if (sum < h.bills[k].owed) {
      h.shares[h.owner] ??= {}
      h.shares[h.owner][k] = (h.shares[h.owner][k] || 0) + (h.bills[k].owed - sum)
    }
  }
  const issue = () => {
    const all = residentsOf(groupJid, host)
    for (const k of SVC_KEYS) {
      const amt = billAmount(hd, k)
      const per = Math.floor(amt / all.length)
      all.forEach((id) => {
        const part = id === h.owner ? amt - per * (all.length - 1) : per
        h.shares[id] ??= {}
        h.shares[id][k] = (h.shares[id][k] || 0) + part
      })
      h.bills[k].owed += amt
      h.bills[k].since ??= h.nextBill
    }
    for (const id of all) {
      const ru = getUser(groupJid, id)
      for (const k of SVC_KEYS) {
        const part = h.shares[id]?.[k] || 0
        if (part <= 0) continue
        if ((ru.money || 0) + (ru.bank || 0) < part) continue
        const fromHand = Math.min(ru.money, part)
        ru.money -= fromHand
        ru.bank -= part - fromHand
        h.shares[id][k] = 0
        h.bills[k].owed = Math.max(0, h.bills[k].owed - part)
        if (h.bills[k].owed === 0) h.bills[k].since = null
      }
    }
    h.nextBill += CONFIG.billPeriod
  }
  if (!Number.isFinite(h.nextBill) || h.nextBill <= 0) h.nextBill = now + CONFIG.billPeriod
  let t = Math.min(h.at ?? host.energyAt ?? now, now)
  let guard = 0
  while (t < now && guard++ < 2000) {
    while (h.nextBill <= t && guard++ < 2000) issue()
    let b = Math.min(now, h.nextBill)
    for (const k of SVC_KEYS) {
      const c = cutAt(h.bills[k])
      if (c > t && c < b) b = c
    }
    const f = regenFactor(h, t)
    const last = h.seg[h.seg.length - 1]
    if (last && last[1] === t && last[2] === f) last[1] = b
    else h.seg.push([t, b, f])
    t = b
  }
  while (h.nextBill <= now && guard++ < 2000) issue()
  if (h.nextBill <= now) h.nextBill = now + CONFIG.billPeriod
  h.at = now
  if (h.seg.length > 500) h.seg.splice(0, h.seg.length - 500)
  return hd
}

const settleEnergy = (groupJid, u, host, hd) => {
  const now = Date.now()
  let e = u.energy || 0
  const from0 = Math.min(u.energyAt || now, now)
  for (const [a, b, f] of host.house.seg) {
    const from = Math.max(a, from0)
    if (b <= from) continue
    e = Math.min(hd.maxEnergy, e + ((b - from) / 3600000) * hd.regen * f)
  }
  u.energy = e
  u.energyAt = now
  const minAt = Math.min(...residentsOf(groupJid, host).map((id) => getUser(groupJid, id).energyAt || now))
  host.house.seg = host.house.seg.filter((sg) => sg[1] > minAt)
}

const updateHome = (groupJid, u) => {
  const now = Date.now()
  const host = houseHost(groupJid, u)
  const hd = host && HOUSE_BY_ID.get(host.house.id)
  if (!hd) {
    u.house = null
    u.houseOf = null
    u.energy = 0
    u.energyAt = now
    return null
  }
  advanceHouse(groupJid, host)
  settleEnergy(groupJid, u, host, hd)
  return hd
}

const hasEnergy = (groupJid, u, r) => {
  updateHome(groupJid, u)
  return !!houseHost(groupJid, u) && u.energy >= energyCost(r)
}

const noHouseBox = () =>
  box('🏠 SIN CASA', [
    'Sin casa no hay energía, y sin energía no podés robar.',
    `👉 */casas* (desde ${fmt(HOUSES[0].price)})`,
    '👉 */comprar casa <#> [banco]*',
    '🤝 O que un amigo te comparta la suya: te invita con */compartir* y vos usás */aceptarcasa*'
  ])

const energyMsg = (groupJid, u, r) => {
  const host = houseHost(groupJid, u)
  if (!host) return noHouseBox()
  const hd = HOUSE_BY_ID.get(host.house.id)
  const f = regenFactor(host.house, Date.now())
  const lines = [`🔋 Tenés ${Math.floor(u.energy)}/${hd.maxEnergy} y este robo pide ${energyCost(r)}`]
  if (f === 0) lines.push('⛔ Cortaron la luz o el agua: no recargás nada', '👉 Pagá tu parte con */impuestos pagar todo*')
  else {
    if (f < 1) lines.push('⚠️ Hay servicios atrasados: recargás a la mitad (mirá */impuestos*)')
    const hrs = (energyCost(r) - u.energy) / (hd.regen * f)
    lines.push(`⏱️ Tenés la energía necesaria en ~${fmtDur(hrs * 3600000)}`)
  }
  return box('🔋 SIN ENERGÍA', lines)
}

const homeLines = (groupJid, u) => {
  const hd = updateHome(groupJid, u)
  if (!hd)
    return [
      '🏠 No tenés casa',
      'Sin casa no hay energía → no podés robar',
      '👉 */casas* · */comprar casa <#> [banco]*',
      '🤝 O que un amigo te comparta la suya: */aceptarcasa*'
    ]
  const host = houseHost(groupJid, u)
  const h = host.house
  const me = jidOf(groupJid, u)
  const res = residentsOf(groupJid, host)
  const shared = res.length > 1
  const now = Date.now()
  const f = regenFactor(h, now)
  const lines = [`${hd.emoji} ${hd.name}`]
  if (shared) lines.push(`👑 Dueño: ${tag(h.owner)}`, `👥 Conviven: ${res.map(tag).join(', ')}`)
  lines.push(`🔋 Energía: ${Math.floor(u.energy)}/${hd.maxEnergy} (+${Math.round(hd.regen * f)}/h)`, '')
  for (const k of SVC_KEYS) {
    const sv = SERVICES[k]
    const b = h.bills[k]
    const parte = shared ? ` · tu parte ${fmt(h.shares[me]?.[k] || 0)}` : ''
    let st
    if (b.since == null) st = '✅ al día'
    else if (now >= cutAt(b)) st = `⛔ CORTADO · se debe ${fmt(b.owed)}${parte}`
    else st = `⚠️ se debe ${fmt(b.owed)}${parte} · se corta en ${fmtDur(cutAt(b) - now)}`
    lines.push(`${sv.emoji} ${sv.name}: ${st}`)
  }
  lines.push(
    '',
    `🧾 Próxima factura en ${fmtDur(h.nextBill - now)} (${fmt(billTotal(hd))} entre todo${
      shared ? ` · ~${fmt(Math.ceil(billTotal(hd) / res.length))} cada uno` : ''
    })`,
    '💳 Las facturas se descuentan solas de tu mano (o del banco si no alcanza)',
    '👉 Si no te alcanzó: */impuestos pagar <luz|agua|gas|muni|todo> [banco]*' + (shared ? ' · la parte de otro: *... @persona*' : '')
  )
  return lines
}

const payBills = (groupJid, payer, keys, useBank, forId) => {
  updateHome(groupJid, payer)
  const host = houseHost(groupJid, payer)
  const h = host.house
  const target = forId || jidOf(groupJid, payer)
  if (!residentsOf(groupJid, host).includes(target)) return { err: '🏠 Esa persona no vive en tu casa.' }
  const sh = (h.shares[target] ??= {})
  const due = keys.filter((k) => (sh[k] || 0) > 0)
  if (!due.length) return { err: forId ? '🧾 No debe nada de eso 🎉' : '🧾 No debés nada de eso 🎉' }
  const total = due.reduce((a, k) => a + sh[k], 0)
  if (!payWith(payer, total, useBank)) return { err: noFundsMsg(payer, total, useBank) }
  const items = due.map((k) => [k, sh[k]])
  for (const k of due) {
    h.bills[k].owed = Math.max(0, h.bills[k].owed - sh[k])
    sh[k] = 0
    if (h.bills[k].owed === 0) h.bills[k].since = null
  }
  return { items, total, target }
}

const JAIL_BLOCKED = new Set([
  'work', 'crime', 'pescar', 'fish', 'minar', 'mine', 'mendigar', 'beg', 'rob', 'ir', 'go', 'viajar', 'ircf', 'irconamigos', 'crew',
  'aceptar', 'unirme', 'join', 'robar', 'atracar', 'heist', 'dormir', 'sleep', 'descansar'
])

const normTxt = (t) =>
  String(t ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()

// Busca robos por nombre o lugar (todas las palabras tienen que aparecer). Ej: "super", "banco central", "plaza"
const findRobberies = (words) => {
  const ws = words.map(normTxt).filter(Boolean)
  if (!ws.length) return []
  return ROBBERIES.filter((r) => {
    const hay = normTxt(`${r.name} ${r.place}`)
    return ws.every((w) => hay.includes(w))
  })
}

const ambiguousBox = (list, cmd) =>
  box('🔎 VARIOS LUGARES', [
    `Encontré ${list.length} que coinciden:`,
    ...list.slice(0, 10).map((r) => `#${r.id} ${r.emoji} ${r.name} · ${r.place}`),
    ...(list.length > 10 ? [`… y ${list.length - 10} más (sé más específico)`] : []),
    '',
    `👉 Usá el número: */${cmd} <#>* o escribí más del nombre`
  ])

const parseTripArgs = (args) => {
  const VEH_WORDS = ['coche', 'auto', 'moto', 'vehiculo', 'vehículo', 'veh', 'v']
  const DEST_WORDS = ['robo', 'lugar', 'destino']
  let dest = null
  let vehNum = null
  const words = []
  for (let i = 0; i < args.length; i++) {
    const a = args[i].toLowerCase()
    if (a.startsWith('@')) continue
    if (VEH_WORDS.includes(a)) {
      vehNum = parseNum(args[++i])
      continue
    }
    if (DEST_WORDS.includes(a)) {
      dest = parseNum(args[++i])
      continue
    }
    if (a === 'casa') {
      dest = 'casa'
      continue
    }
    if (/\d/.test(a)) {
      if (dest === null) dest = parseNum(a)
      else if (vehNum === null) vehNum = parseNum(a)
      continue
    }
    if (!['carcel', 'cárcel', 'jail'].includes(a)) words.push(args[i])
  }
  let list = null
  if (dest === null && words.length) {
    // 'banco' puede ser parte del nombre (Banco central) o el método de pago: si no matchea, se ignora
    let found = findRobberies(words)
    if (!found.length) found = findRobberies(words.filter((w) => !['banco', 'bank'].includes(w.toLowerCase())))
    if (found.length === 1) dest = found[0].id
    else if (found.length > 1) list = found
  }
  return { dest, vehNum, list }
}

const startTrip = (sock, jid, m, who, u, r, veh, fixedArriveAt, silent = false) => {
  const sk = scopeKey(jid)
  const canonWho = resolveUserJid(who)
  const speed = veh ? veh.speed : 1
  const secs = Math.max(8, Math.round((CONFIG.travelSecsPerKm * r.dist) / speed))
  const arriveAt = fixedArriveAt ?? Date.now() + secs * 1000
  u.loc = r.id
  u.arriveAt = arriveAt
  u.travelVeh = veh ? veh.id : null
  saveDB()
  const wait = arriveAt - Date.now()
  if (wait > 0 && !silent)
    setTimeout(async () => {
      try {
        if (u.loc === r.id && u.arriveAt === arriveAt) {
          const leader = resolveUserJid(crewLeader.get(`${sk}|${canonWho}`))
          const hint =
            leader && leader !== canonWho && crews.get(`${sk}|${leader}`)?.has(canonWho)
              ? `👉 Esperá a que ${tag(leader)} use */robar ${r.id}* para entrar todos juntos`
              : `👉 Ahora usá */robar ${r.id}*`
          await sock.sendMessage(
            jid,
            {
              text: `📍 ${tag(canonWho)} ¡llegaste a *${r.place}*!\n${hint}`,
              mentions: leader ? [canonWho, leader] : [canonWho]
            },
            { quoted: m }
          )
        }
      } catch {}
    }, wait)
  return { secs: Math.max(0, Math.ceil(wait / 1000)), arriveAt }
}

const endFight = (f) => {
  clearTimeout(f.timer)
  const sk = scopeKey(f.jid)
  for (const id of f.members) {
    const k = `${sk}|${resolveUserJid(id)}`
    if (policeFights.get(k) === f) policeFights.delete(k)
  }
}

const payCrew = (groupJid, ids, r, factor, wantedStars = 1) => {
  const lines = []
  const usedGains = new Set()
  const minVal = Math.max(1, Math.floor(r.min * factor * (ids.length > 1 ? CONFIG.crewLootFactor : 1)))
  const maxVal = Math.max(minVal, Math.floor(r.max * factor * (ids.length > 1 ? CONFIG.crewLootFactor : 1)))

  for (const id of ids) {
    const u = getUser(groupJid, id)
    let gain = rand(minVal, maxVal)
    if (ids.length > 1 && maxVal - minVal >= ids.length) {
      let tries = 0
      while (usedGains.has(gain) && tries < 20) {
        gain = rand(minVal, maxVal)
        tries++
      }
      usedGains.add(gain)
    }
    u.money += gain
    const stars = addWanted(u, wantedStars)
    goHome(u)
    lines.push(
      (ids.length > 1 ? `💰 ${tag(id)}: +${fmt(gain)} (💵 ${fmt(u.money)})` : `💰 Botín: ${fmt(gain)}`) +
        ` · 🚨 Búsqueda ${'⭐'.repeat(stars)}`
    )
  }
  saveDB()
  return lines
}

const arrestCrew = (f, { shot = false, mild = false } = {}) => {
  const lines = []
  const solo = f.members.length === 1
  for (const id of f.members) {
    const u = getUser(f.jid, id)
    const who = solo ? '' : `${tag(id)}: `
    let fine = Math.min(u.money, rand(Math.floor(f.r.max * 0.1), Math.floor(f.r.max * 0.25)))
    if (mild) fine = Math.floor(fine / 2)
    if (shot) fine = Math.min(u.money, Math.floor(fine * 1.5))
    u.money -= fine
    lines.push(`${who}❌ Multa: ${fmt(fine)}`)
    if (!mild && u.weapon) {
      if (rand(1, 100) <= CONFIG.weaponLossChance) {
        const lost = loseWeapon(u)
        u.impoundedWeapons.push(lost.id)
        lines.push(`${who}🚓 Arma al corralón: ${lost.emoji} ${lost.name} (recuperala con /recuperar por ${fmt(impoundFeeWeapon(lost))})`)
        if (!WEAPON_BY_ID.get(u.weapon)) lines.push(`${who}🔫 Te quedaste sin armas (recuperala en /confiscados o comprá otra en /armeria)`)
      } else lines.push(`${who}🍀 Conservaste tu arma`)
    }
    if (!mild && id === f.leader && f.vehId && u.vehicles.includes(f.vehId) && rand(1, 100) <= CONFIG.vehicleLossChance) {
      u.vehicles = u.vehicles.filter((x) => x !== f.vehId)
      u.impounded.push(f.vehId)
      const v = VEHICLE_BY_ID.get(f.vehId)
      lines.push(`${who}🚓 Vehículo al corralón: ${v.emoji} ${v.name} (recuperalo con /recuperar por ${fmt(impoundFee(v))})`)
    }
    const jail = sendToJail(u, f.r, mild)
    lines.push(
      `${who}⛓️ Preso ${fmtDur(jail.total)}${jail.reoffend ? ' (🔒 Máxima seguridad por reincidente)' : ''} · Fianza ${fmt(jail.bail)} (/fianza)`
    )
    goHome(u)
  }
  saveDB()
  return lines
}

const startFight = (sock, jid, f) => {
  f.jid = jid
  const sk = scopeKey(jid)
  for (const id of f.members) policeFights.set(`${sk}|${resolveUserJid(id)}`, f)
  f.timer = setTimeout(async () => {
    if (!f.members.some((id) => policeFights.get(`${sk}|${resolveUserJid(id)}`) === f)) return
    endFight(f)
    const shot = rand(1, 100) <= 50
    const lines = arrestCrew(f, { shot })
    try {
      await sock.sendMessage(jid, {
        text: box(shot ? '🔫 LA POLICÍA DISPARÓ' : '🚨 LOS ARRESTARON', [
          `⏱️ Pasaron los ${CONFIG.policeWindow / 1000} segundos sin responder...`,
          ...lines
        ]),
        mentions: f.members
      })
    } catch {}
  }, CONFIG.policeWindow)
}

// ─────────────── 📜 MENÚ ───────────────
// ─────────────── 📖 MENÚ DECORADO ───────────────
const MENU_SECTIONS = [
  {
    "icon": "🎨",
    "title": "MULTIMEDIA",
    "lines": [
      "/s · /sticker",
      "_ej: respondé a una foto con /s_",
      "/toimg · /toimage",
      "_ej: respondé a un sticker con /toimg_"
    ],
    "key": "multimedia"
  },
  {
    "icon": "🎉",
    "title": "DIVERSIÓN",
    "lines": [
      "/howgay @persona",
      "/novios (solo en grupos)",
      "/abrazar @persona · /besar @persona",
      "/golpear @persona · /acariciar @persona"
    ],
    "key": "diversion"
  },
  {
    "key": "juegos",
    "icon": "🎲",
    "title": "JUEGOS Y AZAR",
    "lines": [
      "/ruleta <rojo|negro|verde|par|impar|0-36> <cant|all>",
      "/raspadita <cant|all> · /crash <cant|all> [x]",
      "/caballos <1-6> <cant|all> · /mayormenor <mayor|menor|siete> <cant|all>",
      "/ppt <piedra|papel|tijera> [apuesta]",
      "/trivia → /responder <a|b|c|d> (¡con premio!)",
      "/8ball <pregunta>",
      "/dado [caras] · Ej: /dado 20",
      "/elegir <opción 1> | <opción 2> | ..."
    ]
  },
  {
    "icon": "💰",
    "title": "ECONOMÍA",
    "lines": [
      "/bal [@persona] · /perfil [@persona]",
      "/diario (recompensa diaria con racha 🔥)",
      "/work · /crime · /pescar · /minar · /mendigar",
      "/semanal (premio cada 7 días)",
      "/rob @persona",
      "/pay @persona <cantidad|all>",
      "/slot <cantidad|all> (banco)",
      "/coinflip <cara|cruz> <cantidad>",
      "/blackjack <cantidad> · /bj → /pedir · /plantarse",
      "/top (ranking de este grupo)"
    ],
    "key": "economia"
  },
  {
    "icon": "🏦",
    "title": "BANCO",
    "lines": [
      "/banco · /dep <cant|all> · /withdraw <cant|all>",
      "/transferir @persona <cantidad|all>"
    ],
    "key": "banco"
  },
  {
    "icon": "🛒",
    "title": "TIENDA",
    "lines": [
      "/tienda · /armeria [pág] · /concesionaria [pág]",
      "/comprar <arma|coche|casa> <ID o nombre> [banco]",
      "/regalar @persona <arma|coche> <ID o nombre> [banco]",
      "/misarmas · /equipar <ID o nombre> · /vehiculos"
    ],
    "key": "tienda"
  },
  {
    "icon": "🦹",
    "title": "ROBOS",
    "lines": [
      "/robos [pág] · /ubicacion",
      "/ir <#robo o nombre> [coche <#>]",
      "/ircf @a1 @a2 @a3 @a4 <#robo o nombre> [coche <#>]",
      "/aceptar · /robar <#robo o nombre>",
      "/disparar · /huir · /rendirse",
      "/carcel [@persona] · /fianza [@persona] [banco]",
      "/escapar (preso) · /ir carcel · /desatar @persona (usa 1 ganzúa)",
      "/confiscados · /recuperar <#> [banco]",
      "/casas · /comprar casa <#> [banco]",
      "/casa · /impuestos pagar <luz|agua|gas|muni|todo>",
      "/dormir (con casa: energía completa, 10 veces al día)",
      "/compartir @persona · /aceptarcasa · /salircasa · /echar @persona"
    ],
    "key": "robos"
  },
  {
    "icon": "🌐",
    "title": "INTERNET (APIs gratis sin clave)",
    "lines": [
      "/clima <ciudad> · Ej: /clima Córdoba",
      "/wiki <tema> · Ej: /wiki Messi",
      "/dolar · /cambio <monto> <de> <a>",
      "/cripto [moneda] · Ej: /cripto btc",
      "/traducir <idioma> <texto> · Ej: /traducir en hola",
      "/definir <palabra> · Ej: /definir casa",
      "/pokemon <nombre o #> · Ej: /pokemon pikachu",
      "/anime <nombre> · Ej: /anime naruto",
      "/pais <nombre> · Ej: /pais Argentina",
      "/libro <título o autor> · Ej: /libro El Principito",
      "/feriados [país] · Ej: /feriados AR",
      "/ip <ip o dominio> · Ej: /ip 8.8.8.8",
      "/meme · /chiste · /dato · /consejo",
      "/qr <texto> · Ej: /qr https://google.com",
      "/perro · /gato",
      "/coctel <nombre> · Ej: /coctel margarita",
      "/comida [plato] · Ej: /comida pasta (sin nada = al azar)",
      "/rickmorty <personaje> · Ej: /rickmorty morty",
      "/iss (dónde está la Estación Espacial ahora)",
      "/sismos (terremotos de las últimas 24 h)",
      "/musica <canción o artista> · Ej: /musica queen",
      "/cp <país> <código postal> · Ej: /cp ar 5000",
      "/nombre <nombre> (edad, género y país probables)",
      "/numero [n] (dato curioso de un número)",
      "/sol <ciudad> (amanecer y atardecer)",
      "/frase (frase inspiradora)",
      "/producto <código de barras> · Ej: /producto 7790070410120"
    ],
    "key": "internet"
  },
  {
    "key": "grupo",
    "icon": "👥",
    "title": "GRUPO",
    "lines": [
      "/sortear [premio] (elige un ganador al azar)",
      "/todos [mensaje] (menciona a todos · solo admins)",
      "/grupoinfo (datos del grupo)"
    ]
  },
  {
    "icon": "🛠️",
    "title": "UTILIDAD",
    "lines": [
      "/ping · /estado",
      "/hora [ciudad] · Ej: /hora Tokio",
      "/calc <cuenta> · Ej: /calc (5+3)*2"
    ],
    "key": "util"
  },
  {
    "icon": "👑",
    "title": "SOLO DUEÑO",
    "lines": [
      "/addmoney @persona <cantidad>",
      "/reseteconomy [all] · /resetdinero @persona [mano|banco]",
      "/vincular <número> · /desvincular <número> · /bots · /diag",
      "/apagar [@bot|número] · /encender [@bot|número]",
      "/botgrupo [on|off] [@bot|número] (ver y controlar bots del grupo)",
      "/reiniciar"
    ],
    "key": "dueno"
  }
]

const menuSectionBox = (sec) =>
  `┏━━━❰ ${sec.icon} *${sec.title}* ❱━━━┓\n` +
  sec.lines.map((l) => (l.startsWith('_') ? `┃        ${l}` : `┃ ✦ ${l}`)).join('\n') +
  '\n┗━━━━━━━━━━━━━━━━━━━━┛'

const MENU_INDEX =
  '📚 *SECCIONES* · usá */menu <sección>*\n' +
  MENU_SECTIONS.map((x) => ` ${x.icon} ${x.key}`).join('\n')

const buildFullMenu = () =>
  `╔══════════════════════╗\n   *${CONFIG.botName}*\n   📖 *MENÚ DE COMANDOS*\n╚══════════════════════╝\n\n` +
  MENU_SECTIONS.map(menuSectionBox).join('\n\n') +
  '\n\n💡 _Tip: /menu economia muestra solo esa sección_'

const menuGreeting = () => {
  const h = Number(new Date().toLocaleString('en-US', { hour: 'numeric', hour12: false, timeZone: 'America/Argentina/Buenos_Aires' })) % 24
  return h < 6 ? '🌙 Buenas noches' : h < 13 ? '☀️ Buen día' : h < 20 ? '🌤️ Buenas tardes' : '🌙 Buenas noches'
}

const menuCaption = (sender, botsOnline) => {
  const hora = new Date().toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Argentina/Buenos_Aires' })
  return (
    `╔═══════════════════╗\n  *${CONFIG.botName}*\n╚═══════════════════╝\n` +
    `${menuGreeting()} ${tag(sender)}\n` +
    `🕒 ${hora} · 🤖 ${botsOnline} bot${botsOnline === 1 ? '' : 's'} online\n\n` +
    `${MENU_INDEX}`
  )
}

// Banner: si ponés banner.jpg o banner.png junto al bot, usa ese. Si no, usa el incluido al final del archivo.
let bannerCache = null
const getBanner = () => {
  if (bannerCache) return bannerCache
  for (const f of ['./banner.jpg', './banner.png']) {
    try {
      if (fs.existsSync(f)) return (bannerCache = fs.readFileSync(f))
    } catch {}
  }
  return (bannerCache = Buffer.from(BANNER_B64, 'base64'))
}

// ─────────────── 🎰 TRAGAPERRAS ───────────────
const SLOT_ITEMS = ['🍒', '🍋', '🍉', '🔔', '⭐', '7️⃣']
const slotBoard = (a, b, c, footer = '') =>
  `🎰 *TRAGAPERRAS* 🎰\n╔═══════════════╗\n║  ${a}  ┃  ${b}  ┃  ${c}  ║\n╚═══════════════╝${footer ? '\n' + footer : ''}`

// ─────────────── 🃏 BLACKJACK ───────────────
const SUITS = ['♠️', '♥️', '♦️', '♣️']
const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K']
const bjGames = new Map()

const newDeck = () => {
  const d = []
  for (const s of SUITS) for (const r of RANKS) d.push({ r, s })
  for (let i = d.length - 1; i > 0; i--) {
    const j = rand(0, i)
    ;[d[i], d[j]] = [d[j], d[i]]
  }
  return d
}

const handValue = (hand) => {
  let total = 0
  let aces = 0
  for (const c of hand) {
    if (c.r === 'A') {
      aces++
      total += 11
    } else if (['J', 'Q', 'K'].includes(c.r)) {
      total += 10
    } else {
      total += parseInt(c.r, 10)
    }
  }
  while (total > 21 && aces > 0) {
    total -= 10
    aces--
  }
  return total
}

const showHand = (hand) => hand.map((c) => `${c.r}${c.s}`).join('  ')

const bjBoard = (g, hideDealer, footer = '') =>
  box('🃏 BLACKJACK', [
    `💵 Apuesta: ${fmt(g.bet)}`,
    '',
    `🧑 Vos (${handValue(g.player)}): ${showHand(g.player)}`,
    hideDealer
      ? `🎩 Crupier: ${showHand([g.dealer[0]])}  🎴`
      : `🎩 Crupier (${handValue(g.dealer)}): ${showHand(g.dealer)}`,
    ...(footer ? ['', ...footer.split('\n')] : [])
  ])

const bjResolve = (key, g, user) => {
  clearTimeout(g.timer)
  bjGames.delete(key)
  while (handValue(g.dealer) < 17) g.dealer.push(g.deck.pop())
  const p = handValue(g.player)
  const d = handValue(g.dealer)
  let payout = 0
  let msg
  if (d > 21) {
    payout = g.bet * 2
    msg = `🎉 ¡El crupier se pasó! Ganaste +${fmt(g.bet)}`
  } else if (p > d) {
    payout = g.bet * 2
    msg = `🎉 ¡Ganaste! +${fmt(g.bet)}`
  } else if (p === d) {
    payout = g.bet
    msg = '🤝 Empate, te devuelvo la apuesta'
  } else {
    msg = `💀 Perdiste -${fmt(g.bet)}`
  }
  user.money += payout
  saveDB()
  return bjBoard(g, false, `${msg}\n🏦 Saldo: ${fmt(user.money)}`)
}

// ─────────────── 🔌 CONEXIÓN (PAIRING CODE) ───────────────
const BOOT_TIME = Date.now()
const MAX_SESSIONS = 10
const activeNumbers = new Set()
const OWNERS = new Set()
const activeSockets = new Map()
const openSockets = new Map()
const reconnecting = new Set()
const sessionStats = new Map() // número -> { openAt, lastRx, lastCmd, lastTxOk, lastTxErr, lastTxErrAt, kickedAt }
const statsOf = (n) => {
  const k = String(n)
  let st = sessionStats.get(k)
  if (!st) {
    st = { openAt: 0, lastRx: 0, lastCmd: 0, lastTxOk: 0, lastTxErr: '', lastTxErrAt: 0, kickedAt: 0 }
    sessionStats.set(k, st)
  }
  return st
}
const botSentIds = new Set() // ids de mensajes enviados por los propios bots (para jamás responderse a sí mismos)
const claims = new Map() // id de mensaje -> { by, at, state: working|done|failed, ok, failed }
const originSession = new Map()
const sentBySession = new Map()

const phoneVariants = (raw) => {
  const d = String(raw || '').replace(/\D/g, '')
  if (!d) return []
  const set = new Set([d])
  if (d.startsWith('549') && d.length >= 12) set.add('54' + d.slice(3))
  else if (d.startsWith('54') && !d.startsWith('549') && d.length >= 11) set.add('549' + d.slice(2))
  return [...set]
}

const samePhone = (a, b) => {
  const va = phoneVariants(a)
  const vb = phoneVariants(b)
  if (!va.length || !vb.length) return false
  for (const x of va) {
    for (const y of vb) {
      if (x === y) return true
      if (x.length >= 10 && y.length >= 10 && x.slice(-10) === y.slice(-10)) return true
    }
  }
  return false
}

const isOwnerNumber = (raw) => {
  const d = String(raw || '').replace(/\D/g, '')
  if (!d) return false
  for (const o of OWNERS) {
    if (samePhone(o, d)) return true
  }
  return false
}

const matchBotNumber = (rawDigits) => {
  const d = String(rawDigits || '').replace(/\D/g, '')
  if (!d) return ''
  if (activeNumbers.has(d)) return d
  for (const num of activeNumbers) {
    if (samePhone(num, d)) return num
  }
  if (d.length >= 8) {
    const tail = d.slice(-8)
    for (const num of activeNumbers) {
      if (num.endsWith(tail)) return num
    }
  }
  return ''
}

// ── Estado de conexión / auto-reparación ──
const MAX_MSG_AGE_MS = CONFIG.maxMsgAgeMin * 60 * 1000 // mensajes más viejos que esto se ignoran (cola offline de WhatsApp)
const START_TS = Math.floor(Date.now() / 1000) - 2 // el bot SOLO responde mensajes enviados desde que se prendió (2 s de margen por diferencia de relojes)
const retryCount = new Map() // número -> intentos seguidos de reconexión
const replacedAt = new Map() // número -> momentos en que otro dispositivo lo reemplazó
const connectingSince = new Map() // número -> desde cuándo está "conectando"
const startingNow = new Set() // números que están armando el socket en este momento

const withTimeout = (p, ms, fallback) => Promise.race([p, sleep(ms).then(() => fallback)])
const backoff = (n) => Math.min(3000 * 2 ** Math.min(n, 5), 60000)

const credsFile = (n) => `./auth/${n}/creds.json`
const credsBackupFile = (n) => `./auth/${n}/creds.bak.json`

const isRegistered = (n) => {
  try {
    return Boolean(JSON.parse(fs.readFileSync(credsFile(n), 'utf-8'))?.registered)
  } catch {
    return false
  }
}

// Guarda una copia sana de las credenciales (si el bot se corta justo mientras escribe creds.json, se corrompe)
const backupCreds = (n) => {
  try {
    const raw = fs.readFileSync(credsFile(n), 'utf-8')
    JSON.parse(raw)
    fs.writeFileSync(credsBackupFile(n), raw)
  } catch {}
}

const restoreCredsIfCorrupt = (n) => {
  if (!fs.existsSync(credsFile(n))) return
  try {
    JSON.parse(fs.readFileSync(credsFile(n), 'utf-8'))
    return
  } catch {}
  try {
    const bak = fs.readFileSync(credsBackupFile(n), 'utf-8')
    JSON.parse(bak)
    fs.writeFileSync(credsFile(n), bak)
    console.warn(`♻️ creds.json de +${n} estaba dañado: lo restauré desde el backup.`)
  } catch {}
}

const scheduleReconnect = async (number, delay, onCode) => {
  if (reconnecting.has(number)) return
  reconnecting.add(number)
  await sleep(delay)
  reconnecting.delete(number)
  if (!activeNumbers.has(number)) return // lo desvincularon mientras esperaba
  startSession(number, onCode)
}

let waVersion = null
let waVersionFailAt = 0
const getWAVersion = async () => {
  if (waVersion) return waVersion
  if (Date.now() - waVersionFailAt < 10 * 60 * 1000) return null // falló hace poco: no vuelvo a esperar en cada bot
  const v = await withTimeout(fetchLatestBaileysVersion().then((r) => r?.version || null).catch(() => null), 5000, null)
  if (v) waVersion = v
  else waVersionFailAt = Date.now()
  return v
}

async function startSession(number, onCode) {
  if (startingNow.has(number)) return
  startingNow.add(number)
  let pairingTimeout = null
  try {
    restoreCredsIfCorrupt(number)
    const { state, saveCreds } = await useMultiFileAuthState(`./auth/${number}`)
    const waVer = await getWAVersion()
    if (!waVer) console.warn(`⚠️ [+${number}] No pude obtener la última versión de WhatsApp Web: uso la versión por defecto de Baileys (puede estar vieja y WhatsApp no manda mensajes). Actualizá con: npm i @whiskeysockets/baileys@latest`)
    const pairingNumber = number
    let pairingRequested = false
    const logger = pino({ level: 'error' }) // solo errores graves de Baileys (los avisos como "Buffer timeout" son normales)
    const msgRetryCounterCache = createRetryCache()

    const sock = makeWASocket({
      ...(waVer ? { version: waVer } : {}),
      logger,
      printQRInTerminal: false,
      browser: Browsers.ubuntu('Chrome'),
      auth: {
        creds: state.creds,
        keys: makeCacheableSignalKeyStore(state.keys, logger)
      },
      markOnlineOnConnect: true,
      syncFullHistory: false,
      keepAliveIntervalMs: 20000,
      connectTimeoutMs: 60000,
      defaultQueryTimeoutMs: 60000,
      retryRequestDelayMs: 300,
      msgRetryCounterCache,
      getMessage: async (key) => (key?.id ? messageStore.get(key.id) : undefined),
      shouldIgnoreJid: (j) => j === 'status@broadcast' || j?.endsWith('@broadcast')
    })
    activeSockets.set(number, sock)
    connectingSince.set(number, Date.now())

    if (!sock.authState.creds.registered) {
      pairingTimeout = setTimeout(() => {
        if (!sock.authState.creds.registered) {
          activeSockets.delete(number)
          openSockets.delete(number)
          activeNumbers.delete(number)
          retryCount.delete(number)
          try { sock.end(undefined) } catch {}
          fs.rmSync(`./auth/${number}`, { recursive: true, force: true })
        }
      }, 3 * 60 * 1000)
    }

    // 🛡️ Anti-bucle: se anota el id de TODO lo que envía este bot (así nunca lo procesa como comando)
    // y hay un freno de emergencia si manda demasiados mensajes seguidos al mismo chat.
    {
      const rawSend = sock.sendMessage.bind(sock)
      const sendLog = new Map()
      sock.sendMessage = async (toJid, content, options = {}) => {
        const now = Date.now()
        const arr = (sendLog.get(toJid) || []).filter((t) => now - t < 10000)
        if (arr.length >= 12) {
          console.warn(`🛑 [+${number}] FRENO ANTI-BUCLE: ya mandé 12 mensajes en 10 s a ${toJid}. Descarto este envío.`)
          return null
        }
        arr.push(now)
        sendLog.set(toJid, arr)
        const id = options?.messageId || `3EB0${randomBytes(18).toString('hex').toUpperCase()}`
        botSentIds.add(id)
        if (botSentIds.size > 3000) botSentIds.delete(botSentIds.values().next().value)
        return rawSend(toJid, content, { ...options, messageId: id })
      }
    }

    sock.ev.on('creds.update', async () => {
      try {
        await saveCreds()
        backupCreds(number)
      } catch (e) {
        console.error(`❌ No pude guardar las credenciales de +${number}:`, e?.message || e)
      }
    })
    const syncContacts = (list = []) => {
      for (const c of list) linkParticipant(c)
    }
    sock.ev.on('contacts.upsert', syncContacts)
    sock.ev.on('contacts.update', syncContacts)
    sock.ev.on('lid-mapping.update', (u) => {
      for (const x of Array.isArray(u) ? u : [u]) if (x?.lid && x?.pn) linkJid(x.lid, x.pn)
    })
    sock.ev.on('groups.update', (updates) => {
      for (const u of updates || []) {
        if (u?.id) groupCache.delete(u.id)
      }
    })
    sock.ev.on('group-participants.update', (ev) => {
      if (ev?.id) groupCache.delete(ev.id)
    })

    sock.ev.on('connection.update', async ({ connection, lastDisconnect, qr }) => {
      if (qr && !sock.authState.creds.registered && pairingNumber && !pairingRequested) {
        pairingRequested = true
        let pretty = null
        try {
          const code = await sock.requestPairingCode(pairingNumber)
          pretty = code.match(/.{1,4}/g)?.join('-') || code
          console.log(`\n🔑 CÓDIGO PARA +${number}: ${pretty}\n`)
        } catch (e) {
          console.error('❌ No se pudo generar el código:', e.message)
          pairingRequested = false
          if (onCode) {
            try { await onCode(null, e.message) } catch {}
          }
        }
        if (pretty && onCode) {
          try { await onCode(pretty) } catch {}
        }
      }

      if (connection === 'open') {
        if (pairingTimeout) { clearTimeout(pairingTimeout); pairingTimeout = null }
        reconnecting.delete(number)
        retryCount.delete(number)
        connectingSince.delete(number)
        activeNumbers.add(number)
        openSockets.set(number, sock)
        if (sock.user?.lid && sock.user?.id) linkJid(sock.user.lid, sock.user.id)
        if (sock.user?.lid) linkJid(sock.user.lid, `${number}@s.whatsapp.net`)
        backupCreds(number)
        statsOf(number).openAt = Date.now()
        console.log(`✅ Bot conectado: +${number} (${openSockets.size}/${MAX_SESSIONS})`)
      }

      if (connection === 'close') {
        if (pairingTimeout) { clearTimeout(pairingTimeout); pairingTimeout = null }

        // Si este socket ya fue reemplazado por uno nuevo, no hacemos nada (evita dos sockets del mismo número peleándose)
        if (activeSockets.get(number) !== sock) {
          if (openSockets.get(number) === sock) openSockets.delete(number)
          return
        }
        activeSockets.delete(number)
        openSockets.delete(number)
        connectingSince.delete(number)

        const code = new Boom(lastDisconnect?.error)?.output?.statusCode
        const registered = Boolean(sock.authState.creds.registered)

        if (code === DisconnectReason.loggedOut) {
          console.warn(`🚪 +${number} cerró la sesión desde el celular: borro la sesión guardada.`)
          activeNumbers.delete(number)
          reconnecting.delete(number)
          retryCount.delete(number)
          fs.rmSync(`./auth/${number}`, { recursive: true, force: true })
          if (!registered && onCode) {
            try { await onCode(null, 'WhatsApp rechazó la vinculación (sesión cerrada)') } catch {}
          }
          return
        }

        // Normal justo después de vincular: WhatsApp pide reconectar. Se reconecta enseguida con las credenciales nuevas.
        if (code === DisconnectReason.restartRequired) {
          console.log(`🔁 +${number}: WhatsApp pidió reiniciar la conexión (es normal), reconectando...`)
          scheduleReconnect(number, 500)
          return
        }

        // Se cortó antes de terminar de vincular
        if (!registered) {
          const tries = retryCount.get(number) || 0
          if (onCode && tries < 2) {
            retryCount.set(number, tries + 1)
            console.warn(`⚠️ +${number}: se cortó antes de vincular (código ${code ?? '?'}), reintento ${tries + 1}/2...`)
            scheduleReconnect(number, 2000, onCode)
            return
          }
          activeNumbers.delete(number)
          reconnecting.delete(number)
          retryCount.delete(number)
          fs.rmSync(`./auth/${number}`, { recursive: true, force: true })
          if (onCode) {
            try { await onCode(null, `WhatsApp cortó la conexión antes de vincular (código ${code ?? '?'})`) } catch {}
          }
          return
        }

        // Otro dispositivo/instancia tomó la sesión. Reintenta con calma; si se pelean mucho, se rinde.
        if (code === DisconnectReason.connectionReplaced) {
          const now = Date.now()
          const arr = (replacedAt.get(number) || []).filter((t) => now - t < 30 * 60 * 1000)
          arr.push(now)
          replacedAt.set(number, arr)
          if (arr.length > 3) {
            console.warn(`⚠️ +${number} fue reemplazado ${arr.length} veces en 30 min: seguro hay OTRA instancia del bot (o ese número abierto en otro lado). No me rindo: sigo intentando cada 3 min.`)
            scheduleReconnect(number, 3 * 60 * 1000)
            return
          }
          console.warn(`⚠️ Sesión +${number} reemplazada en otro lado. Reintento en 60 s (${arr.length}/3).`)
          scheduleReconnect(number, 60000)
          return
        }

        // Cualquier otro corte (internet, timeout, 428, 500, etc.): reconecta con espera creciente
        const n = retryCount.get(number) || 0
        retryCount.set(number, n + 1)
        const wait = backoff(n)
        console.warn(`🔄 +${number} desconectado (código ${code ?? '?'}). Reconectando en ${Math.round(wait / 1000)} s...`)
        scheduleReconnect(number, wait)
      }
    })

    sock.ev.on('messages.upsert', async ({ messages, type }) => {
      if (type === 'notify') console.log(`📥 [+${number}] mensaje nuevo (${messages?.length || 0})`)
      statsOf(number).lastRx = Date.now()
      for (const m of messages || []) {
        if (m?.key?.id && m?.message) rememberMessage(m.key.id, m.message)
      }
      if (type !== 'notify') return
      let stale = 0
      let oldest = 0
      const jobs = []
      for (const m of messages) {
        try {
          const ts = Number(m.messageTimestamp?.toString?.() ?? m.messageTimestamp ?? 0)
          if (ts) {
            const age = Date.now() - ts * 1000
            // Mensajes que WhatsApp entrega tarde (cola offline al reconectar): se ignoran para no responder horas después
            if (ts < START_TS || age > MAX_MSG_AGE_MS) {
              if (stale === 0) console.log(`🕒 [+${number}] ignoro mensaje de antes de prenderse el bot (${Math.round(age / 1000)} s de antigüedad)`)
              stale++
              oldest = Math.max(oldest, age)
              continue
            }
          }
          jobs.push(
            handle(sock, m, number).catch((e) => {
              console.error(`❌ Error en comando (+${number}):`, e)
            })
          )
        } catch (e) {
          console.error(`❌ Error en comando (+${number}):`, e)
        }
      }
      await Promise.allSettled(jobs)
      if (stale) console.log(`⏭️ [+${number}] ignoré ${stale} mensaje(s) viejo(s) (el más viejo de hace ${Math.round(oldest / 60000)} min)`)
    })
  } catch (e) {
    if (pairingTimeout) clearTimeout(pairingTimeout)
    console.error(`❌ Error al conectar +${number}:`, e.message)
    activeSockets.delete(number)
    openSockets.delete(number)
    connectingSince.delete(number)
    if (fs.existsSync(credsFile(number))) {
      const n = retryCount.get(number) || 0
      retryCount.set(number, n + 1)
      scheduleReconnect(number, backoff(n))
    } else {
      activeNumbers.delete(number)
    }
  } finally {
    startingNow.delete(number)
  }
}

// Vigilante: cada minuto revisa que todos los bots vinculados estén realmente conectados y revive los que no
function startWatchdog() {
  setInterval(() => {
    for (const number of [...activeNumbers]) {
      try {
        if (reconnecting.has(number) || startingNow.has(number)) continue
        if (!isRegistered(number)) continue // todavía vinculándose
        const sock = activeSockets.get(number)
        if (!sock) {
          console.warn(`🩺 +${number} no tenía conexión: la reviví.`)
          startSession(number)
          continue
        }
        const isOpen = openSockets.get(number) === sock
        const wsOpen = sock.ws?.isOpen ?? (sock.ws?.readyState === undefined ? true : sock.ws.readyState === 1)
        if (isOpen && !wsOpen) {
          console.warn(`🩺 +${number} figuraba conectado pero el socket estaba muerto: reconecto.`)
          try { sock.end(undefined) } catch {}
        } else if (!isOpen && Date.now() - (connectingSince.get(number) || Date.now()) > 3 * 60 * 1000) {
          console.warn(`🩺 +${number} llevaba más de 3 min "conectando": reinicio la conexión.`)
          try { sock.end(undefined) } catch {}
        }
        // Sesión "sorda": figura conectada pero hace rato no le llega NADA mientras a los otros bots sí
        if (isOpen && wsOpen) {
          const st = statsOf(number)
          const now = Date.now()
          const idle = now - (st.lastRx || st.openAt || now)
          const othersActive = [...sessionStats.entries()].some(([n, o]) => n !== String(number) && openSockets.has(n) && now - o.lastRx < 3 * 60 * 1000)
          if (idle > CONFIG.deafIdleMin * 60 * 1000 && othersActive && now - (st.kickedAt || 0) > 30 * 60 * 1000) {
            st.kickedAt = now
            console.warn(`🩺 +${number} hace ${Math.round(idle / 60000)} min que no recibe nada y los otros bots sí: reconecto esa sesión.`)
            try { sock.end(undefined) } catch {}
          }
        }
      } catch (e) {
        console.error('🩺 Error en el vigilante:', e?.message || e)
      }
    }
  }, 60 * 1000)
}

const GROUP_CTRL_CMDS = new Set([
  'botgrupo',
  'botgroup',
  'estadobots',
  'botsgrupo',
  'apagar',
  'apagarbot',
  'off',
  'encender',
  'on',
  'prender'
])

const isBotDisabledInGroup = (groupJid, botNum) => {
  if (!groupJid) return false
  if (db.offGroups?.[groupJid]) return true
  const disabledList = db.disabledBotsByGroup?.[groupJid] || []
  return disabledList.some((x) => samePhone(x, botNum))
}

const triviaGames = new Map()
const dropLog = new Map()
const logDrop = (sessionNumber, jid, reason) => {
  const k = `${sessionNumber}|${jid}|${reason}`
  const now = Date.now()
  if (now - (dropLog.get(k) || 0) < 60000) return
  dropLog.set(k, now)
  console.log(`🔇 [+${sessionNumber}] no respondo en ${jid}: ${reason}`)
}

async function handle(sock, m, sessionNumber) {
  const ctl = { claim: null }
  try {
    await handleCore(sock, m, sessionNumber, ctl)
  } catch (e) {
    if (ctl.claim && !ctl.claim.ok) ctl.claim.failed = true
    throw e
  } finally {
    if (ctl.claim) ctl.claim.state = ctl.claim.failed && !ctl.claim.ok ? 'failed' : 'done'
  }
}

async function handleCore(sock, m, sessionNumber, ctl) {
  const jid = m.key.remoteJid
  if (!jid || jid === 'status@broadcast' || !m.message || !sock?.user?.id) return
  if (m.key.id && botSentIds.has(m.key.id)) return // lo envió un bot: nunca se procesa como comando

  if (m.key.participant && m.key.participantAlt) linkJid(m.key.participant, m.key.participantAlt)
  if (m.key.remoteJid && m.key.remoteJidAlt) linkJid(m.key.remoteJid, m.key.remoteJidAlt)

  if (m.key.fromMe && m.key.id) {
    originSession.set(m.key.id, String(sessionNumber))
    if (originSession.size > 500) originSession.delete(originSession.keys().next().value)
    if (m.key.participant?.endsWith('@lid')) linkJid(m.key.participant, `${sessionNumber}@s.whatsapp.net`)
  }

  const content = normalizeMessageContent(m.message)
  if (!content) return
  let text = getText(content).trim()
  // También acepta el punto como prefijo (.menu = /menu), como en la versión vieja del bot
  if (/^\.[a-zA-Z]/.test(text)) text = CONFIG.prefix + text.slice(1)
  if (!text.startsWith(CONFIG.prefix)) return

  const [cmdRaw, ...args] = text.slice(CONFIG.prefix.length).split(/\s+/)
  const cmd = cmdRaw.toLowerCase()
  const isGroup = jid.endsWith('@g.us')

  // Obtiene metadata en caché (0 llamadas extra a WhatsApp después de la primera vez)
  const meta = isGroup ? await getGroupMeta(sock, jid, false, 1200) : null // máx. 1,2 s si todavía no hay datos del grupo

  // Si este bot está desactivado en este grupo, solo deja pasar comandos de control de grupo
  if (isGroup && isBotDisabledInGroup(jid, sessionNumber) && !GROUP_CTRL_CMDS.has(cmd)) {
    logDrop(sessionNumber, jid, 'este bot (o todos) está apagado en el grupo (usá /encender)')
    return
  }

  // Si el grupo está en "Solo administradores pueden enviar mensajes" y este bot NO es admin,
  // dejamos pasar el mensaje sin marcarlo como visto para que responda otro bot que sí sea admin
  if (isGroup && meta && !canBotSendInGroup(meta, sessionNumber, sock) && !GROUP_CTRL_CMDS.has(cmd)) {
    logDrop(sessionNumber, jid, 'el grupo es "solo admins" y este bot no es admin')
    return
  }

  // Deduplicación: evita respuestas repetidas cuando varios bots están en el mismo grupo
  const seenKey = GROUP_CTRL_CMDS.has(cmd) ? `${sessionNumber}:${m.key.id}` : m.key.id
  // El primer bot al que le llega el mensaje responde y listo (los demás lo ignoran)
  if (claims.has(seenKey)) return
  ctl.claim = { by: String(sessionNumber), at: Date.now(), state: 'working', ok: false, failed: false }
  claims.set(seenKey, ctl.claim)
  if (claims.size > 1000) claims.delete(claims.keys().next().value)

  const botJid = resolveUserJid(sock.user.id)
  const isBotAccount = (id) => !CONFIG.botCountsAsPerson && id === botJid
  const rawSender = m.key.fromMe
    ? `${sessionNumber}@s.whatsapp.net`
    : m.key.participantAlt || m.key.participant || m.key.remoteJidAlt || jid
  const ctx0 = getCtx(content)
  await withTimeout(
    ensureLinked(sock, isGroup ? jid : null, [rawSender, ...(ctx0.mentionedJid || []), ctx0.participant].filter(Boolean)).catch(() => {}),
    1200,
    null
  ) // nunca más de 1,2 s: si no se resuelve ahora, sigue en segundo plano
  const sender = resolveUserJid(rawSender)
  const senderNum = jidKey(sender)
  const isOwner = isOwnerNumber(senderNum) || (!!m.key.fromMe && isOwnerNumber(sessionNumber))

  db.offGroups ??= {}
  db.disabledBotsByGroup ??= {}
  if (isGroup && isBotDisabledInGroup(jid, sessionNumber) && !(isOwner && GROUP_CTRL_CMDS.has(cmd))) return

  statsOf(sessionNumber).lastCmd = Date.now()
  console.log(`📩 [+${sessionNumber}] ${CONFIG.prefix}${cmd} (${isGroup ? 'grupo' : 'privado'}) de +${senderNum}`)

  const ctx = getCtx(content)
  const mentioned = (ctx.mentionedJid || []).map(resolveUserJid).filter(Boolean)
  const quotedSender = resolveUserJid(ctx.participant)
  const target = mentioned[0] || quotedSender || sender
  const reply = async (t, extra = {}) => {
    try {
      const sent = await sock.sendMessage(jid, { text: t, ...extra }, { quoted: m })
      if (ctl.claim) ctl.claim.ok = true
      statsOf(sessionNumber).lastTxOk = Date.now()
      if (sent?.key?.id) {
        sentBySession.set(sent.key.id, String(sessionNumber))
        if (sentBySession.size > 500) sentBySession.delete(sentBySession.keys().next().value)
        if (sent?.message) rememberMessage(sent.key.id, sent.message)
      }
      return sent
    } catch (err) {
      console.error(`❌ [+${sessionNumber}] Falló envío en ${jid}:`, err?.message || err)
      if (ctl.claim) ctl.claim.failed = true
      {
        const st = statsOf(sessionNumber)
        st.lastTxErr = String(err?.message || err).slice(0, 80)
        st.lastTxErrAt = Date.now()
      }
      return null
    }
  }

  const handleBankTransfer = (toRaw, amtArg) => {
    const to = resolveUserJid(toRaw)
    const u = getUser(jid, sender)
    if (!to || !amtArg)
      return reply(
        box('🏦 TRANSFERENCIA BANCARIA', [
          'Uso: /transferir @persona <cantidad|all>',
          'Ej: /transferir @juan 500',
          `🏦 Tu banco: ${fmt(u.bank)}`
        ])
      )
    if (to === sender) return reply('😅 No podés transferirte a vos mismo.')
    const amount = parseAmount(amtArg, u.bank)
    if (!amount || amount <= 0) return reply('💸 Cantidad inválida.')
    if (amount > u.bank) return reply(`💸 No tenés tanto en el banco. Tu banco: ${fmt(u.bank)}`)
    const rcv = getUser(jid, to)
    u.bank -= amount
    rcv.bank += amount
    saveDB()
    return reply(
      box('🏦 TRANSFERENCIA EXITOSA', [
        `📤 De: ${tag(sender)}`,
        `📥 Para: ${tag(to)}`,
        `💰 Transferido: ${fmt(amount)}`,
        `🏦 Tu banco: ${fmt(u.bank)}`,
        `🏦 Banco de ${tag(to)}: ${fmt(rcv.bank)}`
      ]),
      { mentions: [sender, to] }
    )
  }

  if (JAIL_BLOCKED.has(cmd)) {
    const me = getUser(jid, sender)
    if (me.cuffed && !isJailed(me))
      return reply(
        box('⛓️ ESTÁS ESPOSADO', [
          'Te escapaste de la cárcel pero seguís con las esposas puestas',
          '🗝️ Un amigo con ganzúas tiene que usar */desatar @vos*',
          `🛒 Las ganzúas se compran en la armería: */comprar ganzua* (${fmt(CONFIG.lockpickPrice)} c/u)`
        ])
      )
    if (isJailed(me))
      return reply(
        box('⛓️ ESTÁS PRESO', [
          `⏱️ Te quedan ${fmtDur(me.jail.until - Date.now())}`,
          `💰 Fianza ahora: ${fmt(bailNow(me))}`,
          '👉 Pagá con */fianza* (o que un amigo use */fianza @vos*) o esperá',
          me.jail?.noEscape || me.jail?.escapeTried
            ? '🔒 Ya no podés usar */escapar* en esta condena'
            : '🏃 Tenés 1 solo intento de */escapar* (si fallás te suman +1h)'
        ])
      )
  }

  switch (cmd) {
    case 'menu':
    case 'help':
    case 'ayuda':
    case 'start': {
      const want = normTxt(args[0] || '')
      if (want) {
        const sec = MENU_SECTIONS.find((x) => x.key === want || x.key.startsWith(want) || normTxt(x.title).startsWith(want))
        if (!sec) return reply(`❌ No encontré esa sección.\n\n${MENU_INDEX}`)
        return reply(menuSectionBox(sec))
      }
      // UN SOLO mensaje: el banner con todo el menú como texto (si no se puede mandar la imagen, va solo el texto)
      const fullText = `${menuCaption(sender, openSockets.size)}\n\n${buildFullMenu()}`
      try {
        await sock.sendMessage(jid, { image: getBanner(), caption: fullText, mentions: [sender] }, { quoted: m })
        if (ctl.claim) ctl.claim.ok = true
        return
      } catch {}
      return reply(fullText, { mentions: [sender] })
    }

    case 's':
    case 'sticker': {
      const media = findMedia(content, ['image'])
      if (!media) return reply('🖼️ Mandá o respondé a una imagen con */s*')
      await sock.sendMessage(jid, { react: { text: '⏳', key: m.key } })
      try {
        const buffer = await streamToBuffer(await downloadContentFromMessage(media.node, 'image'))
        const metaImg = await imageSize(buffer)
        const out = await imageToSticker(buffer, CONFIG.stickerSize)
        await sock.sendMessage(jid, { sticker: out }, { quoted: m })
        await reply(
          box('STICKER LISTO', [
            `📐 ${metaImg.width}x${metaImg.height}px`,
            `✅ ${CONFIG.stickerSize}x${CONFIG.stickerSize}px`
          ])
        )
        return sock.sendMessage(jid, { react: { text: '✅', key: m.key } })
      } catch (e) {
        await sock.sendMessage(jid, { react: { text: '❌', key: m.key } })
        return reply(
          /ENOENT|ffmpeg/i.test(e.message)
            ? '⚠️ Falta *ffmpeg* en Termux. Instalalo con: `pkg install ffmpeg -y`'
            : `⚠️ No pude crear el sticker: ${e.message}`
        )
      }
    }

    case 'toimg':
    case 'toimage': {
      const q = ctx.quotedMessage ? normalizeMessageContent(ctx.quotedMessage) : null
      if (!q?.stickerMessage) return reply('🏷️ Respondé a un *sticker* con */toimg*')
      await sock.sendMessage(jid, { react: { text: '⏳', key: m.key } })
      try {
        const buffer = await streamToBuffer(await downloadContentFromMessage(q.stickerMessage, 'sticker'))
        const png = await webpToPng(buffer)
        await sock.sendMessage(jid, { image: png, caption: '🖼️ ¡Aquí tenés tu imagen! ✨' }, { quoted: m })
        return sock.sendMessage(jid, { react: { text: '✅', key: m.key } })
      } catch (e) {
        await sock.sendMessage(jid, { react: { text: '❌', key: m.key } })
        return reply(
          /ENOENT|ffmpeg/i.test(e.message)
            ? '⚠️ Falta *ffmpeg* en Termux. Instalalo con: `pkg install ffmpeg -y`'
            : `⚠️ No pude convertir el sticker: ${e.message}`
        )
      }
    }

    case 'howgay': {
      const pct = rand(1, 100)
      const bar = '█'.repeat(Math.round(pct / 10)) + '░'.repeat(10 - Math.round(pct / 10))
      return reply(`🏳️‍🌈 *MEDIDOR GAY* 🏳️‍🌈\n\n${tag(target)} es *${pct}%* gay\n[${bar}]`, {
        mentions: [target]
      })
    }

    case 'novios':
    case 'ship': {
      if (!isGroup) return reply('👥 Solo en grupos.')
      const gMeta = meta || (await getGroupMeta(sock, jid))
      if (!gMeta) return reply('⚠️ No pude leer los miembros del grupo. Probá de nuevo.')
      const members = gMeta.participants.map(participantJid).filter((id) => id && !isBotAccount(id))
      if (members.length < 2) return reply('😅 Faltan personas.')
      const a = pick(members)
      let b = pick(members)
      while (b === a) b = pick(members)
      return reply(`💞 *¡Nuevo ship!* 💞\n\n💘 ${tag(a)} ✖️ ${tag(b)}`, { mentions: [a, b] })
    }

    case 'balance':
    case 'bal':
    case 'money': {
      const u = getUser(jid, target)
      const wStars = getWanted(u)
      return reply(
        box('BILLETERA', [
          `👤 ${tag(target)}`,
          `💵 En mano: ${fmt(u.money)}`,
          `🏦 Banco: ${fmt(u.bank)}`,
          ...(wStars > 0
            ? [`🚨 Policía buscándote: ${'⭐'.repeat(wStars)} (${wStars}/5) · -${wStars * CONFIG.wantedPenaltyPerStar}% en robos`]
            : [])
        ]),
        { mentions: [target] }
      )
    }

    case 'work': {
      const u = getUser(jid, sender)
      const left = u.lastWork + CONFIG.workCooldown - Date.now()
      if (left > 0) return reply(`⏳ Volvé a trabajar en *${timeLeft(left)}*`)
      const gain = rand(100, 500)
      u.money += gain
      u.lastWork = Date.now()
      saveDB()
      return reply(box('💼 TRABAJO', [`✅ Ganaste: ${fmt(gain)}`, `💰 Saldo: ${fmt(u.money)}`]))
    }

    case 'crime': {
      const u = getUser(jid, sender)
      const left = u.lastCrime + CONFIG.crimeCooldown - Date.now()
      if (left > 0) return reply(`🚔 Esperá *${timeLeft(left)}*`)
      u.lastCrime = Date.now()
      if (Math.random() < 0.5) {
        const gain = rand(300, 900)
        u.money += gain
        saveDB()
        return reply(box('🦹 CRIMEN', [`✅ Ganaste: ${fmt(gain)}`, `💰 Saldo: ${fmt(u.money)}`]))
      }
      const loss = Math.min(u.money, rand(200, 500))
      u.money -= loss
      saveDB()
      return reply(box('🚨 TE ATRAPARON', [`❌ Multa: ${fmt(loss)}`, `💰 Saldo: ${fmt(u.money)}`]))
    }

    case 'slot': {
      const u = getUser(jid, sender)
      const bet = parseAmount(args[0], u.bank)
      if (!bet || bet < CONFIG.minBet)
        return reply(`🎰 Uso: */slot <cantidad|all>* (usa el banco) · Ej: */slot 100* · Mín: ${fmt(CONFIG.minBet)}`)
      if (bet > u.bank) return reply(`💸 Sin saldo en el banco. Tenés: ${fmt(u.bank)}`)
      u.bank -= bet
      saveDB()

      const spin = () => pick(SLOT_ITEMS)
      const sent = await sock.sendMessage(
        jid,
        { text: slotBoard('❓', '❓', '❓', '🎲 Girando (Banco)...') },
        { quoted: m }
      )
      const edit = (t) => sock.sendMessage(jid, { text: t, edit: sent.key })

      const r = [spin(), spin(), spin()]
      await sleep(800)
      await edit(slotBoard(spin(), spin(), spin(), '🎲 Girando...'))
      await sleep(800)
      await edit(slotBoard(r[0], spin(), spin(), '🎲 Girando...'))
      await sleep(800)
      await edit(slotBoard(r[0], r[1], spin(), '🎲 Girando...'))
      await sleep(800)

      let mult = 0
      let label = '💀 Perdiste todo'
      if (r[0] === r[1] && r[1] === r[2]) {
        if (r[0] === '7️⃣') {
          mult = 10
          label = '🔥💎 ¡JACKPOT 777! x10'
        } else {
          mult = 5
          label = '🎉 ¡Tres iguales! x5'
        }
      } else if (r[0] === r[1] || r[1] === r[2] || r[0] === r[2]) {
        mult = 2
        label = '😎 ¡Dos iguales! x2'
      }
      const win = bet * mult
      u.bank += win
      saveDB()
      return edit(
        slotBoard(
          r[0],
          r[1],
          r[2],
          `${label}\n💰 ${mult > 0 ? `+${fmt(win)}` : `-${fmt(bet)}`}\n🏦 Banco: ${fmt(u.bank)}`
        )
      )
    }

    case 'coinflip':
    case 'cf': {
      const u = getUser(jid, sender)
      const choice = (args[0] || '').toLowerCase()
      if (!['cara', 'cruz'].includes(choice)) return reply('🪙 Uso: */coinflip <cara|cruz> <cantidad>* · Ej: */cf cara 50*')
      const bet = parseAmount(args[1], u.money)
      if (!bet || bet < CONFIG.minBet) return reply(`🪙 Mínimo: ${fmt(CONFIG.minBet)}`)
      if (bet > u.money) return reply(`💸 Saldo: ${fmt(u.money)}`)
      const result = pick(['cara', 'cruz'])
      const won = result === choice
      u.money += won ? bet : -bet
      saveDB()
      return reply(
        box('🪙 COINFLIP', [
          `Elegiste: *${choice}* · Salió: *${result}*`,
          won ? `🎉 +${fmt(bet)}` : `💀 -${fmt(bet)}`,
          `🏦 Saldo: ${fmt(u.money)}`
        ])
      )
    }

    // ═══════════ 💸 NUEVAS FORMAS DE GANAR PLATA ═══════════
    case 'pescar':
    case 'fish': {
      const u = getUser(jid, sender)
      const left = (u.lastFish || 0) + CONFIG.fishCooldown - Date.now()
      if (left > 0) return reply(`🎣 Los peces están asustados. Volvé a pescar en *${timeLeft(left)}*`)
      u.lastFish = Date.now()
      const catches = [
        { n: '👢 una bota vieja', min: 0, max: 0, w: 12 },
        { n: '🐟 una sardina', min: 40, max: 90, w: 30 },
        { n: '🐠 un pez payaso', min: 80, max: 160, w: 22 },
        { n: '🐡 un pez globo', min: 120, max: 220, w: 16 },
        { n: '🦀 un cangrejo', min: 150, max: 260, w: 10 },
        { n: '🦈 un tiburón bebé', min: 250, max: 450, w: 6 },
        { n: '🐙 un pulpo gigante', min: 350, max: 600, w: 3 },
        { n: '💎 un cofre del tesoro', min: 700, max: 1200, w: 1 }
      ]
      let r = rand(1, catches.reduce((a, c) => a + c.w, 0))
      const c = catches.find((x) => (r -= x.w) <= 0) || catches[1]
      const gain = c.max ? rand(c.min, c.max) : 0
      u.money += gain
      saveDB()
      return reply(
        box('🎣 PESCA', [
          `Pescaste ${c.n}`,
          gain ? `✅ Lo vendiste por: ${fmt(gain)}` : '😅 No vale nada, la tiraste',
          `💰 Saldo: ${fmt(u.money)}`
        ])
      )
    }

    case 'minar':
    case 'mine': {
      const u = getUser(jid, sender)
      const left = (u.lastMine || 0) + CONFIG.mineCooldown - Date.now()
      if (left > 0) return reply(`⛏️ Estás cansado. Volvé a minar en *${timeLeft(left)}*`)
      u.lastMine = Date.now()
      if (Math.random() < 0.15) {
        saveDB()
        return reply(box('⛏️ MINA', ['💥 ¡Se derrumbó el túnel! Saliste corriendo sin nada.', `💰 Saldo: ${fmt(u.money)}`]))
      }
      const ores = [
        { n: '🪨 carbón', min: 60, max: 140, w: 35 },
        { n: '🔩 hierro', min: 120, max: 240, w: 28 },
        { n: '🥉 cobre', min: 180, max: 320, w: 18 },
        { n: '🥈 plata', min: 280, max: 480, w: 11 },
        { n: '🥇 oro', min: 450, max: 750, w: 6 },
        { n: '💎 diamante', min: 800, max: 1400, w: 2 }
      ]
      let r = rand(1, ores.reduce((a, o) => a + o.w, 0))
      const o = ores.find((x) => (r -= x.w) <= 0) || ores[0]
      const gain = rand(o.min, o.max)
      u.money += gain
      saveDB()
      return reply(box('⛏️ MINA', [`Encontraste ${o.n}`, `✅ Ganaste: ${fmt(gain)}`, `💰 Saldo: ${fmt(u.money)}`]))
    }

    case 'mendigar':
    case 'beg': {
      const u = getUser(jid, sender)
      const left = (u.lastBeg || 0) + CONFIG.begCooldown - Date.now()
      if (left > 0) return reply(`🙏 Ya pediste hace poco. Volvé en *${timeLeft(left)}*`)
      u.lastBeg = Date.now()
      if (Math.random() < 0.25) {
        saveDB()
        return reply(box('🙏 MENDIGAR', [pick(['😒 Nadie te dio nada.', '🐕 Un perro te ladró y se fue.', '🚶 Todos hicieron como que no te veían.']), `💰 Saldo: ${fmt(u.money)}`]))
      }
      const gain = rand(30, 160)
      u.money += gain
      saveDB()
      return reply(
        box('🙏 MENDIGAR', [
          pick(['👵 Una abuela te dio unas monedas.', '🧑‍💼 Un empresario te tiró un billete.', '🎸 Un músico callejero compartió su gorra.', '🍀 Encontraste plata en el piso.']),
          `✅ Ganaste: ${fmt(gain)}`,
          `💰 Saldo: ${fmt(u.money)}`
        ])
      )
    }

    case 'semanal':
    case 'weekly': {
      const u = getUser(jid, sender)
      const left = (u.lastWeekly || 0) + CONFIG.weeklyCooldown - Date.now()
      if (left > 0) return reply(`🎁 Tu premio semanal llega en *${timeLeft(left)}*`)
      u.lastWeekly = Date.now()
      const gain = rand(2000, 3500)
      u.money += gain
      saveDB()
      return reply(box('🎁 PREMIO SEMANAL', [`✅ Cobraste: ${fmt(gain)}`, `💰 Saldo: ${fmt(u.money)}`, '⏳ Volvé en 7 días']))
    }

    // ═══════════ 🎲 NUEVAS APUESTAS (usan la plata en mano) ═══════════
    case 'raspadita':
    case 'scratch': {
      const u = getUser(jid, sender)
      const bet = parseAmount(args[0], u.money)
      if (!bet || bet < CONFIG.minBet) return reply(`🎟️ Uso: */raspadita <cantidad|all>* · Mín: ${fmt(CONFIG.minBet)}\n2 iguales = recuperás · 3 iguales = x8 · 3 💎 = x20`)
      if (bet > u.money) return reply(`💸 No tenés tanto. En mano: ${fmt(u.money)}`)
      u.money -= bet
      saveDB()
      const sy = ['🍒', '🍋', '🔔', '⭐', '💎']
      const r = [pick(sy), pick(sy), pick(sy)]
      const sent = await sock.sendMessage(jid, { text: box('🎟️ RASPADITA', ['❓ ❓ ❓', '🪙 Raspando...']) }, { quoted: m })
      const edit = (t) => sock.sendMessage(jid, { text: t, edit: sent.key })
      await sleep(900)
      await edit(box('🎟️ RASPADITA', [`${r[0]} ❓ ❓`, '🪙 Raspando...']))
      await sleep(900)
      await edit(box('🎟️ RASPADITA', [`${r[0]} ${r[1]} ❓`, '🪙 Raspando...']))
      await sleep(900)
      let mult = 0
      let label = '💀 Nada, mala suerte'
      if (r[0] === r[1] && r[1] === r[2]) {
        mult = r[0] === '💎' ? 20 : 8
        label = r[0] === '💎' ? '🔥 ¡TRES DIAMANTES! x20' : '🎉 ¡Tres iguales! x8'
      } else if (r[0] === r[1] || r[1] === r[2] || r[0] === r[2]) {
        mult = 1
        label = '😅 Dos iguales: recuperás tu plata'
      }
      const win = bet * mult
      u.money += win
      saveDB()
      return edit(
        box('🎟️ RASPADITA', [
          `${r[0]} ${r[1]} ${r[2]}`,
          label,
          mult > 1 ? `💰 +${fmt(win - bet)}` : mult === 1 ? '💰 ±0' : `💰 -${fmt(bet)}`,
          `💵 Saldo: ${fmt(u.money)}`
        ])
      )
    }

    case 'caballos':
    case 'horses':
    case 'carrera': {
      const u = getUser(jid, sender)
      const horse = parseInt(args[0], 10)
      const bet = parseAmount(args[1], u.money)
      if (!(horse >= 1 && horse <= 6) || !bet || bet < CONFIG.minBet)
        return reply(`🏇 Uso: */caballos <1-6> <cantidad|all>* · Ej: */caballos 3 100*\nSi gana tu caballo cobrás x5 · Mín: ${fmt(CONFIG.minBet)}`)
      if (bet > u.money) return reply(`💸 No tenés tanto. En mano: ${fmt(u.money)}`)
      u.money -= bet
      saveDB()
      const FINISH = 14
      const pos = [0, 0, 0, 0, 0, 0]
      const frames = []
      let winners = []
      while (!winners.length) {
        for (let i = 0; i < 6; i++) pos[i] += rand(0, 3)
        frames.push([...pos])
        const top = Math.max(...pos)
        if (top >= FINISH) winners = pos.map((p, i) => (p === top ? i : -1)).filter((i) => i >= 0)
      }
      const winner = pick(winners)
      const track = (ps, extra) =>
        box('🏇 CARRERA', [
          ...ps.map((p, i) => `${i + 1} ${'·'.repeat(Math.min(p, FINISH))}🐎${'·'.repeat(Math.max(0, FINISH - p))}🏁${i + 1 === horse ? ' ⬅️' : ''}`),
          ...(extra ? ['', ...extra] : [])
        ])
      const sent = await sock.sendMessage(jid, { text: track([0, 0, 0, 0, 0, 0], ['🔔 ¡Largaron!']) }, { quoted: m })
      const edit = (t) => sock.sendMessage(jid, { text: t, edit: sent.key })
      const shown = Math.min(3, frames.length - 1)
      for (let k = 1; k <= shown; k++) {
        await sleep(1000)
        await edit(track(frames[Math.floor((frames.length - 1) * (k / (shown + 1)))], ['🏇 Corriendo...']))
      }
      await sleep(1000)
      const final = frames[frames.length - 1].map((p, i) => (i === winner ? Math.max(p, FINISH) : Math.min(p, FINISH - 1)))
      const won = winner + 1 === horse
      const win = won ? bet * 5 : 0
      u.money += win
      saveDB()
      return edit(
        track(final, [
          `🏆 Ganó el caballo *${winner + 1}*`,
          won ? `🎉 +${fmt(win - bet)}` : `💀 -${fmt(bet)}`,
          `💵 Saldo: ${fmt(u.money)}`
        ])
      )
    }

    case 'crash': {
      const u = getUser(jid, sender)
      const bet = parseAmount(args[0], u.money)
      const target = args[1] ? parseFloat(String(args[1]).replace(',', '.').replace(/x/i, '')) : 2
      if (!bet || bet < CONFIG.minBet || !(target >= 1.1 && target <= 50))
        return reply(`🚀 Uso: */crash <cantidad|all> [multiplicador]* · Ej: */crash 100 2.5*\nElegí hasta qué multiplicador (1.1 a 50) querés llegar antes de que el cohete explote. Por defecto 2x.`)
      if (bet > u.money) return reply(`💸 No tenés tanto. En mano: ${fmt(u.money)}`)
      u.money -= bet
      saveDB()
      const r = Math.random()
      const crashAt = Math.min(1000, Math.max(1, Math.floor((0.96 / (1 - r)) * 100) / 100))
      const won = crashAt >= target
      const win = won ? Math.floor(bet * target) : 0
      u.money += win
      saveDB()
      return reply(
        box('🚀 CRASH', [
          `🎯 Tu objetivo: *${target}x*`,
          `💥 El cohete explotó en: *${crashAt.toFixed(2)}x*`,
          won ? `🎉 +${fmt(win - bet)}` : `💀 -${fmt(bet)}`,
          `💵 Saldo: ${fmt(u.money)}`
        ])
      )
    }

    case 'mayormenor':
    case 'hl':
    case 'dados2': {
      const u = getUser(jid, sender)
      const side = normTxt(args[0] || '')
      const bet = parseAmount(args[1], u.money)
      const sideKey = ['mayor', 'alto', 'alta'].includes(side) ? 'mayor' : ['menor', 'bajo', 'baja'].includes(side) ? 'menor' : ['siete', '7'].includes(side) ? 'siete' : ''
      if (!sideKey || !bet || bet < CONFIG.minBet)
        return reply(`🎲 Uso: */mayormenor <mayor|menor|siete> <cantidad|all>* · Ej: */mayormenor mayor 100*\nSe tiran 2 dados: mayor (8-12) x2 · menor (2-6) x2 · siete exacto x5 · Mín: ${fmt(CONFIG.minBet)}`)
      if (bet > u.money) return reply(`💸 No tenés tanto. En mano: ${fmt(u.money)}`)
      u.money -= bet
      const d1 = rand(1, 6)
      const d2 = rand(1, 6)
      const sum = d1 + d2
      const res = sum > 7 ? 'mayor' : sum < 7 ? 'menor' : 'siete'
      const won = res === sideKey
      const win = won ? bet * (sideKey === 'siete' ? 5 : 2) : 0
      u.money += win
      saveDB()
      return reply(
        box('🎲 MAYOR O MENOR', [
          `🎲 ${d1} + ${d2} = *${sum}* (${res})`,
          `Apostaste a: *${sideKey}*`,
          won ? `🎉 +${fmt(win - bet)}` : `💀 -${fmt(bet)}`,
          `💵 Saldo: ${fmt(u.money)}`
        ])
      )
    }

    case 'bank':
    case 'banco': {
      if (['transferir', 'enviar', 'pay', 'transf'].includes((args[0] || '').toLowerCase())) {
        const subArgs = args.slice(1)
        const amtArg = subArgs.find(
          (a) => !a.startsWith('@') && (/^(all|todo|todos)$/i.test(a) || /\d/.test(a))
        )
        return handleBankTransfer(mentioned[0] || quotedSender, amtArg)
      }
      const u = getUser(jid, target)
      return reply(
        box('🏦 BANCO', [
          `👤 ${tag(target)}`,
          `💵 Mano: ${fmt(u.money)}`,
          `🏦 Banco: ${fmt(u.bank)}`,
          `💰 Total: ${fmt(u.money + u.bank)}`
        ]),
        { mentions: [target] }
      )
    }

    case 'dep':
    case 'deposit':
    case 'depositar': {
      const u = getUser(jid, sender)
      const amount = parseAmount(args[0], u.money)
      if (!amount || amount <= 0) return reply(`🏦 Uso: */dep <cantidad|all>* · Ej: */dep 500* · Mano: ${fmt(u.money)}`)
      if (amount > u.money) return reply(`💸 Mano: ${fmt(u.money)}`)
      u.money -= amount
      u.bank += amount
      saveDB()
      return reply(
        box('🏦 DEPÓSITO', [`✅ +${fmt(amount)} al banco`, `💵 Mano: ${fmt(u.money)}`, `🏦 Banco: ${fmt(u.bank)}`])
      )
    }

    case 'withdraw':
    case 'with':
    case 'retirar': {
      const u = getUser(jid, sender)
      const amount = parseAmount(args[0], u.bank)
      if (!amount || amount <= 0) return reply(`🏦 Uso: */withdraw <cantidad|all>* · Ej: */withdraw 200* · Banco: ${fmt(u.bank)}`)
      if (amount > u.bank) return reply(`💸 Banco: ${fmt(u.bank)}`)
      u.bank -= amount
      u.money += amount
      saveDB()
      return reply(
        box('🏦 RETIRO', [`✅ -${fmt(amount)} del banco`, `💵 Mano: ${fmt(u.money)}`, `🏦 Banco: ${fmt(u.bank)}`])
      )
    }

    case 'transferir':
    case 'transferirbanco':
    case 'transfbanco':
    case 'bancopay':
    case 'tbank': {
      const amtArg = args.find(
        (a) => !a.startsWith('@') && (/^(all|todo|todos)$/i.test(a) || /\d/.test(a))
      )
      return handleBankTransfer(mentioned[0] || quotedSender, amtArg)
    }

    case 'rob': {
      const victim = mentioned[0] || quotedSender
      if (!victim || victim === sender) return reply('🥷 Uso: */rob @persona* · Ej: */rob @juan*')
      const u = getUser(jid, sender)
      const left = u.lastRob + CONFIG.robCooldown - Date.now()
      if (left > 0) return reply(`🚔 Esperá *${timeLeft(left)}*`)
      const v = getUser(jid, victim)
      if (v.money < CONFIG.minRobTarget)
        return reply(`😅 ${tag(victim)} no tiene casi nada en mano.`, { mentions: [victim] })
      u.lastRob = Date.now()
      const w = WEAPON_BY_ID.get(u.weapon)
      const chance = Math.min(75, 35 + (w ? w.power * 3 : 0))
      if (rand(1, 100) <= chance) {
        const stolen = Math.max(1, Math.floor((v.money * rand(10, 35)) / 100))
        v.money -= stolen
        u.money += stolen
        saveDB()
        return reply(
          box('🥷 ROBO EXITOSO', [`🎯 ${tag(victim)}`, `💰 +${fmt(stolen)}`, `💵 Mano: ${fmt(u.money)}`]),
          { mentions: [victim] }
        )
      }
      const fine = Math.min(u.money, rand(150, 450))
      u.money -= fine
      v.money += fine
      const lines = [`🎯 ${tag(victim)}`, `❌ Multa: ${fmt(fine)}`]
      if (w && rand(1, 100) <= CONFIG.playerRobWeaponLoss) {
        loseWeapon(u)
        u.impoundedWeapons.push(w.id)
        lines.push(`🚓 Confiscada: ${w.name} (recuperala en /confiscados por ${fmt(impoundFeeWeapon(w))})`)
      }
      saveDB()
      return reply(box('🚨 TE PILLARON', lines), { mentions: [victim] })
    }

    case 'tienda':
    case 'store':
      return reply(
        box('🛒 TIENDA', [
          '/armeria [pág]',
          '/concesionaria [pág]',
          '/comprar <arma|coche> <ID> [banco]',
          '/regalar @user <arma|coche> <ID> [banco]'
        ])
      )

    case 'armeria':
    case 'armas':
    case 'weapons': {
      const u = getUser(jid, sender)
      const pg = paginate(WEAPONS, parseNum(args[0]), 10)
      const lines = pg.items.map((w) => `${u.weapons.includes(w.id) ? '✅' : '▫️'} ${weaponLine(w)}`)
      if (pg.page < pg.pages) lines.push('', `/armeria ${pg.page + 1} → siguiente`)
      lines.push('', `🗝️ Ganzúa · 💸 ${fmt(CONFIG.lockpickPrice)} c/u · tenés ${u.picks}`, '👉 */comprar ganzua [cantidad] [banco]*')
      return reply(box(`🔫 ARMERÍA ${pg.page}/${pg.pages}`, lines))
    }

    case 'concesionaria':
    case 'coches':
    case 'autos': {
      const u = getUser(jid, sender)
      const pg = paginate(VEHICLES_CATALOG, parseNum(args[0]), 10)
      const lines = pg.items.map((v) => `${u.vehicles.includes(v.id) ? '✅' : '▫️'} ${vehicleLine(v)}`)
      if (pg.page < pg.pages) lines.push('', `/concesionaria ${pg.page + 1} → siguiente`)
      return reply(box(`🚗 CONCESIONARIA ${pg.page}/${pg.pages}`, lines))
    }

    case 'comprar':
    case 'buy': {
      const u = getUser(jid, sender)
      const kind = (args[0] || '').toLowerCase()
      let n = /^\d+$/.test(args[1] || '') ? parseNum(args[1]) : NaN
      const useBank = hasBankFlag(args)
      const isW = ['arma', 'armas'].includes(kind)
      const isV = ['coche', 'coches', 'auto', 'autos', 'moto', 'vehiculo', 'vehículo', 'vehiculos', 'vehículos'].includes(
        kind
      )
      const isH = ['casa', 'casas', 'hogar', 'house'].includes(kind)
      if (['ganzua', 'ganzuas', 'ganzúa', 'ganzúas', 'lockpick'].includes(kind)) {
        const qty = parseNum(args.find((a, i) => i > 0 && /^\d+$/.test(a))) || 1
        if (qty < 1 || qty > 100) return reply('🗝️ Podés comprar de 1 a 100 ganzúas. Ej: */comprar ganzua 3*')
        const total = qty * CONFIG.lockpickPrice
        if (!payWith(u, total, useBank)) return reply(noFundsMsg(u, total, useBank))
        u.picks += qty
        saveDB()
        return reply(
          box('🗝️ COMPRA EXITOSA', [
            `Ganzúa x${qty}`,
            `💸 -${fmt(total)}`,
            `🗝️ Ganzúas: ${u.picks}`,
            useBank ? `🏦 Banco: ${fmt(u.bank)}` : `💵 Mano: ${fmt(u.money)}`
          ])
        )
      }
      if (!n && (isW || isV || isH)) {
        const catalog = isW ? WEAPONS : isV ? VEHICLES : HOUSES
        const found = findByName(catalog, args.slice(1))
        if (found.length === 1) n = found[0].id
        else if (found.length > 1)
          return reply(manyBox(found, (x) => `#${x.id} ${x.emoji} ${x.name} · ${fmt(x.price)}`, '👉 Usá el número: */comprar ' + kind + ' <#>*'))
      }
      if ((!isW && !isV && !isH) || !n)
        return reply('🛒 Uso: */comprar <arma|coche|casa> <ID> [banco]* · Ej: */comprar arma 12 banco* · */comprar casa 2*')
      if (isH) {
        const hd = HOUSE_BY_ID.get(n)
        if (!hd) return reply(`❌ No existe la casa #${n} (mirá */casas*)`)
        updateHome(jid, u)
        const meId = jidOf(jid, u)
        if (u.houseOf) {
          const hostU = houseHost(jid, u)
          if (hostU && shareOf(hostU.house, meId) > 0)
            return reply('🧾 Pagá tu parte de las facturas antes de mudarte: */impuestos pagar todo*')
        }
        const cur = u.house ? HOUSE_BY_ID.get(u.house.id) : null
        if (cur && cur.id === hd.id) return reply(`✅ Ya vivís en ${hd.name}`)
        if (cur && hd.price <= cur.price) return reply('🏠 Solo podés mudarte a una casa mejor que la que tenés.')
        if (cur && SVC_KEYS.some((k) => u.house.bills[k].owed > 0))
          return reply('🧾 Hay facturas sin pagar en la casa: pagalas antes de mudarte (*/impuestos pagar todo*)')
        const credit = cur ? Math.floor(cur.price * 0.5) : 0
        const price = hd.price - credit
        if (!payWith(u, price, useBank)) return reply(noFundsMsg(u, price, useBank))
        if (u.houseOf) {
          const hostU = houseHost(jid, u)
          if (hostU) hostU.house.members = hostU.house.members.filter((x) => x !== meId)
          u.houseOf = null
        }
        const members = u.house ? [...(u.house.members || [])] : []
        for (const id of members) updateHome(jid, getUser(jid, id))
        u.house = newHouseState(hd, meId, members)
        u.energy = hd.maxEnergy
        u.energyAt = Date.now()
        saveDB()
        return reply(
          box('🏠 COMPRA EXITOSA', [
            `${hd.emoji} ${hd.name}`,
            `💸 -${fmt(price)}${credit ? ` (te descontamos ${fmt(credit)} por tu casa anterior)` : ''}`,
            `🔋 Energía: ${hd.maxEnergy}/${hd.maxEnergy} (+${hd.regen}/h)`,
            `🧾 Facturas: ${fmt(billTotal(hd))} cada ${fmtDur(CONFIG.billPeriod)} (*/impuestos*)`,
            ...(members.length ? [`👥 Siguen viviendo con vos: ${members.map(tag).join(', ')}`] : []),
            useBank ? `🏦 Banco: ${fmt(u.bank)}` : `💵 Mano: ${fmt(u.money)}`
          ]),
          { mentions: members }
        )
      }
      if (isW) {
        const w = WEAPON_BY_ID.get(n)
        if (!w) return reply(`❌ No existe el arma #${n}`)
        if (u.weapons.includes(w.id)) return reply(`✅ Ya tenés ${w.name}`)
        if (u.impoundedWeapons.includes(w.id))
          return reply(`🚓 ${w.name} está en el corralón: recuperala con */confiscados* por ${fmt(impoundFeeWeapon(w))}`)
        if (!payWith(u, w.price, useBank)) return reply(noFundsMsg(u, w.price, useBank))
        u.weapons.push(w.id)
        const cur = WEAPON_BY_ID.get(u.weapon)
        if (!cur || w.power > cur.power) u.weapon = w.id
        saveDB()
        return reply(
          box('🔫 COMPRA EXITOSA', [
            `${w.emoji} ${w.name} (⚡${w.power})`,
            `💸 -${fmt(w.price)}`,
            useBank ? `🏦 Banco: ${fmt(u.bank)}` : `💵 Mano: ${fmt(u.money)}`
          ])
        )
      }
      const v = VEHICLE_BY_ID.get(n)
      if (!v) return reply(`❌ No existe el vehículo #${n}`)
      if (u.vehicles.includes(v.id)) return reply(`✅ Ya tenés ${v.name}`)
      if (!payWith(u, v.price, useBank)) return reply(noFundsMsg(u, v.price, useBank))
      u.vehicles.push(v.id)
      saveDB()
      return reply(
        box('🚗 COMPRA EXITOSA', [
          `${v.emoji} ${v.name} (⚡x${v.speed})`,
          `💸 -${fmt(v.price)}`,
          useBank ? `🏦 Banco: ${fmt(u.bank)}` : `💵 Mano: ${fmt(u.money)}`
        ])
      )
    }

    case 'regalar':
    case 'gift':
    case 'obsequiar': {
      const u = getUser(jid, sender)
      const to = resolveUserJid(mentioned[0] || quotedSender)
      const useBank = hasBankFlag(args)
      const cleanArgs = args.filter((a) => !a.startsWith('@') && !['banco', 'bank'].includes(a.toLowerCase()))
      let kind = (cleanArgs[0] || '').toLowerCase()
      let n = parseNum(cleanArgs[1])
      if (/^\d+$/.test(kind) && cleanArgs[1]) {
        n = parseNum(kind)
        kind = cleanArgs[1].toLowerCase()
      }
      const isW = ['arma', 'armas', 'weapon'].includes(kind)
      const isV = [
        'coche',
        'coches',
        'auto',
        'autos',
        'moto',
        'vehiculo',
        'vehículo',
        'vehiculos',
        'vehículos',
        'vehicle'
      ].includes(kind)
      if (!n && (isW || isV)) {
        const nameWords = cleanArgs.filter((a, i) => i > 0 || !['arma', 'armas', 'weapon', 'coche', 'coches', 'auto', 'autos', 'moto', 'vehiculo', 'vehículo', 'vehiculos', 'vehículos', 'vehicle'].includes(a.toLowerCase())).filter((a) => a.toLowerCase() !== kind)
        const found = findByName(isW ? WEAPONS : VEHICLES, nameWords)
        if (found.length === 1) n = found[0].id
        else if (found.length > 1)
          return reply(manyBox(found, (x) => `#${x.id} ${x.emoji} ${x.name} · ${fmt(x.price)}`, '👉 Usá el número: */regalar @persona <arma|coche> <#>*'))
      }
      if (!to || (!isW && !isV) || !n) return reply('🎁 Uso: */regalar @persona <arma|coche> <número> [banco]* · Ej: */regalar @juan arma 12 banco*')
      if (to === sender) return reply('😅 No podés regalarte cosas a vos mismo.')
      const rcv = getUser(jid, to)
      if (isW) {
        const w = WEAPON_BY_ID.get(n)
        if (!w) return reply(`❌ No existe el arma #${n}`)
        if (rcv.weapons.includes(w.id)) return reply(`✅ ${tag(to)} ya tiene ${w.name}`, { mentions: [to] })
        if (!payWith(u, w.price, useBank)) return reply(noFundsMsg(u, w.price, useBank))
        rcv.weapons.push(w.id)
        const cur = WEAPON_BY_ID.get(rcv.weapon)
        if (!cur || w.power > cur.power) rcv.weapon = w.id
        saveDB()
        return reply(
          box('🎁 REGALO ENTREGADO', [`📤 ${tag(sender)} ➜ ${tag(to)}`, `${w.emoji} ${w.name}`, `💸 -${fmt(w.price)}`]),
          { mentions: [sender, to] }
        )
      }
      const v = VEHICLE_BY_ID.get(n)
      if (!v) return reply(`❌ No existe el vehículo #${n}`)
      if (rcv.vehicles.includes(v.id)) return reply(`✅ ${tag(to)} ya tiene ${v.name}`, { mentions: [to] })
      if (!payWith(u, v.price, useBank)) return reply(noFundsMsg(u, v.price, useBank))
      rcv.vehicles.push(v.id)
      saveDB()
      return reply(
        box('🎁 REGALO ENTREGADO', [`📤 ${tag(sender)} ➜ ${tag(to)}`, `${v.emoji} ${v.name}`, `💸 -${fmt(v.price)}`]),
        { mentions: [sender, to] }
      )
    }

    case 'misarmas':
    case 'inventario':
    case 'inv': {
      const u = getUser(jid, sender)
      const owned = u.weapons.map((id) => WEAPON_BY_ID.get(id)).sort((a, b) => b.power - a.power)
      if (!owned.length) return reply('🔫 No tenés armas. Usá */comprar arma 5*')
      return reply(
        box(
          '🎒 TUS ARMAS',
          owned.map((w) => `${u.weapon === w.id ? '✅' : '▫️'} #${w.id} ${w.emoji} ${w.name} · ⚡${w.power}`)
        )
      )
    }

    case 'equipar':
    case 'equip': {
      const u = getUser(jid, sender)
      let id = /^\d+$/.test(args[0] || '') ? parseNum(args[0]) : NaN
      if (!id) {
        const mine = u.weapons.map((wid) => WEAPON_BY_ID.get(wid)).filter(Boolean)
        const found = findByName(mine, args)
        if (found.length === 1) id = found[0].id
        else if (found.length > 1)
          return reply(manyBox(found, (x) => `#${x.id} ${x.emoji} ${x.name} · ⚡${x.power}`, '👉 Usá el número: */equipar <#>*'))
      }
      if (!id || !u.weapons.includes(id)) return reply('❌ Arma no encontrada en tu inventario.')
      const w = WEAPON_BY_ID.get(id)
      u.weapon = id
      saveDB()
      return reply(box('🎒 EQUIPADA', [`${w.emoji} ${w.name} (⚡${w.power})`]))
    }

    case 'vehiculos':
    case 'vehículos':
    case 'garage':
    case 'misvehiculos': {
      const u = getUser(jid, sender)
      if (!u.vehicles.length) return reply('🚗 No tenés vehículos. Usá */comprar coche 3*')
      return reply(
        box(
          '🚗 TUS VEHÍCULOS',
          u.vehicles.map((id, i) => {
            const v = VEHICLE_BY_ID.get(id)
            return `#${i + 1} ${v.emoji} ${v.name} · ⚡x${v.speed}`
          })
        )
      )
    }

    case 'robos':
    case 'heists':
    case 'atracos': {
      const pg = paginate(ROBBERIES, parseNum(args[0]), 7)
      const me = getUser(jid, sender)
      const wStars = getWanted(me)
      const pw = WEAPON_BY_ID.get(me.weapon)?.power ?? 0
      const bestV = me.vehicles.map((id) => VEHICLE_BY_ID.get(id)).sort((a, b) => b.speed - a.speed)[0] || null
      const lines = []
      if (wStars > 0) {
        lines.push(`🚨 Policía buscándote: ${'⭐'.repeat(wStars)} (-${wStars * CONFIG.wantedPenaltyPerStar}% éxito · se calma en ${timeLeft(me.wantedUntil - Date.now())})`, '')
      }
      for (const r of pg.items) {
        lines.push(`*#${r.id}* ${r.emoji} ${r.name}${r.veh ? ' · 🚗 ideal' : ''}`)
        lines.push(`   📍 ${r.place} · 📏 ${r.dist} km`)
        lines.push(`   💰 ${fmt(r.min)}–${fmt(r.max)}`)
        lines.push(
          `   🎯 ${heistChance(r, pw, null, 1, wStars)}% a pie` +
            (bestV ? ` · ${heistChance(r, pw, bestV, 1, wStars)}% en ${bestV.emoji}` : '') +
            ` · arma ideal ⚡${r.minPower}+`
        )
      }
      lines.push('', '🎯 = tu chance con tu arma equipada (sin arma o vehículo igual podés intentar, con menos suerte)', 'Ej: /ir 3 · /ir 3 coche 1 · /robar 3')
      if (pg.page < pg.pages) lines.push(`/robos ${pg.page + 1} → siguiente`)
      return reply(box(`🦹 ROBOS ${pg.page}/${pg.pages}`, lines))
    }

    case 'ir':
    case 'go':
    case 'viajar': {
      const u = getUser(jid, sender)
      if (policeFights.has(scopedKey(jid, sender))) return reply('🚓 Respondé: */disparar* · */huir* · */rendirse*')
      const { dest, vehNum, list } = parseTripArgs(args)
      if (args.some((a) => a.toLowerCase() === 'casa')) {
        clearCrew(jid, sender)
        leaveCrew(jid, sender)
        goHome(u)
        saveDB()
        return reply('🏠 Volviste a tu casa.')
      }
      if (args.some((a) => ['carcel', 'cárcel', 'jail'].includes(a.toLowerCase()))) {
        clearCrew(jid, sender)
        leaveCrew(jid, sender)
        u.loc = 'carcel'
        u.arriveAt = Date.now() + CONFIG.jailTripSecs * 1000
        u.travelVeh = null
        saveDB()
        return reply(
          box('⛓️ VAS A LA CÁRCEL', [
            `🚶 Llegás en ${timeLeft(CONFIG.jailTripSecs * 1000)}`,
            u.picks > 0 ? `🗝️ Ganzúas: ${u.picks}` : `⚠️ No tenés ganzúas: */comprar ganzua* (${fmt(CONFIG.lockpickPrice)} c/u)`,
            '🏃 Tu amigo preso usa */escapar* y tiene más chances si lo estás esperando',
            '🔓 Cuando salga esposado, usá */desatar @amigo*'
          ])
        )
      }
      if (list) return reply(ambiguousBox(list, 'ir'))
      if (!(dest > 0)) return reply('🚀 Uso: */ir <#robo o nombre> [coche <#>] ó /ir casa ó /ir carcel* · Ej: */ir 3 coche 1* · */ir banco central*')
      const r = ROBBERIES[dest - 1]
      if (!r) return reply(`❌ No existe el robo #${dest}`)
      if (!hasEnergy(jid, u, r)) {
        saveDB()
        return reply(energyMsg(jid, u, r))
      }
      let veh = null
      if (vehNum !== null) {
        const vid = u.vehicles[vehNum - 1]
        if (!(vehNum > 0) || !vid) return reply(`❌ No tenés el vehículo #${vehNum}`)
        veh = VEHICLE_BY_ID.get(vid)
      }
      if (u.loc === r.id && Date.now() >= u.arriveAt && (!veh || veh.id === u.travelVeh))
        return reply(`📍 Ya estás en ${r.place}. Usá */robar ${r.id}*`)
      clearCrew(jid, sender)
      leaveCrew(jid, sender)
      const trip = startTrip(sock, jid, m, sender, u, r, veh)
      const wStars = getWanted(u)
      return reply(
        box('🚀 VIAJANDO', [
          `${r.emoji} #${r.id} ${r.name}`,
          `📍 ${r.place} · 📏 ${r.dist} km`,
          veh ? `${veh.emoji} ${veh.name} (⚡x${veh.speed})` : '🚶 A pie',
          `⏱️ Llegás en ${timeLeft(trip.secs * 1000)}`,
          ...(wStars > 0 ? [`🚨 Ojo: la policía te está buscando (${'⭐'.repeat(wStars)} · -${wStars * CONFIG.wantedPenaltyPerStar}% éxito)`] : [])
        ])
      )
    }

    case 'ubicacion':
    case 'ubicación':
    case 'donde':
    case 'where': {
      const u = getUser(jid, sender)
      let where = '🏠 Estás en tu casa'
      if (u.loc === 'carcel') {
        const left = u.arriveAt - Date.now()
        where = left > 0 ? `🚶 Viajando a la cárcel (${timeLeft(left)})` : '⛓️ Estás en la cárcel (esperando a un amigo)'
      }
      if (u.cuffed) where += ' · ⛓️ esposado'
      if (typeof u.loc === 'number') {
        const r = ROBBERIES[u.loc - 1]
        const left = u.arriveAt - Date.now()
        where = left > 0 ? `🚶 Viajando a ${r.place} (${timeLeft(left)})` : `📍 ${r.place} (#${r.id})`
      }
      const w = WEAPON_BY_ID.get(u.weapon)
      const wStars = getWanted(u)
      return reply(
        box('📍 UBICACIÓN', [
          where,
          w ? `${w.emoji} ${w.name} (⚡${w.power})` : '🔫 Sin arma',
          wStars > 0
            ? `🚨 Policía buscándote: ${'⭐'.repeat(wStars)} (${wStars}/5) · se calma en ${timeLeft(u.wantedUntil - Date.now())}`
            : '✅ Sin búsqueda policial'
        ])
      )
    }

    case 'robar':
    case 'atracar':
    case 'heist': {
      const sk = scopeKey(jid)
      const u = getUser(jid, sender)
      let n = parseNum(args[0])
      if (!n) {
        const found = findRobberies(args)
        if (found.length === 1) n = found[0].id
        else if (found.length > 1) return reply(ambiguousBox(found, 'robar'))
      }
      if (!n) return reply('🦹 Uso: */robar <#robo o nombre>* · Ej: */robar 3* (antes: */ir 3*)')
      const r = ROBBERIES[n - 1]
      if (!r) return reply(`❌ No existe el robo #${n}`)
      if (policeFights.has(`${sk}|${sender}`)) return reply('🚓 Respondé: */disparar* · */huir* · */rendirse*')
      const myLeader = resolveUserJid(crewLeader.get(`${sk}|${sender}`))
      if (myLeader && myLeader !== sender && crews.get(`${sk}|${myLeader}`)?.has(sender)) {
        if (getUser(jid, myLeader).loc === r.id)
          return reply(`🤝 Solo ${tag(myLeader)} puede usar */robar ${r.id}* para entrar juntos.`, {
            mentions: [myLeader]
          })
        leaveCrew(jid, sender)
      }
      if (u.loc !== r.id)
        return reply(`📍 Tenés que ir a *${r.place}*\n👉 */ir ${r.id}* (o */ir ${r.id} coche 1*)`)
      const travelLeft = u.arriveAt - Date.now()
      if (travelLeft > 0) return reply(`🚶 Llegás en *${timeLeft(travelLeft)}*`)
      if (!hasEnergy(jid, u, r)) {
        saveDB()
        return reply(energyMsg(jid, u, r))
      }
      const crewIds = [sender]
      const skipped = []
      for (const id of crews.get(`${sk}|${sender}`) || []) {
        const cid = resolveUserJid(id)
        if (cid === sender || crewIds.includes(cid)) continue
        const mu = getUser(jid, cid)
        let why = null
        if (mu.loc !== r.id) why = 'no está en el lugar'
        else if (Date.now() < mu.arriveAt) why = `todavía viaja (${timeLeft(mu.arriveAt - Date.now())})`
        else if (isJailed(mu)) why = 'está preso'
        else if (!hasEnergy(jid, mu, r)) why = `sin energía (necesita ${energyCost(r)}, usá /dormir)`
        else if (policeFights.has(`${sk}|${cid}`)) why = 'tiene la policía encima'
        if (why) skipped.push(`${tag(cid)}: ${why}`)
        else crewIds.push(cid)
      }
      const crewMentions = [...(crews.get(`${sk}|${sender}`) || [])]
      const bestPower = Math.max(...crewIds.map((id) => WEAPON_BY_ID.get(getUser(jid, id).weapon)?.power ?? 0))
      const maxWanted = Math.max(...crewIds.map((id) => getWanted(getUser(jid, id))))
      const v = VEHICLE_BY_ID.get(u.travelVeh)
      const chance = heistChance(r, bestPower, v, crewIds.length, maxWanted)
      const need = energyCost(r)
      for (const id of crewIds) {
        const cu = getUser(jid, id)
        cu.lastHeist = Date.now()
        cu.energy = Math.max(0, cu.energy - need)
      }
      clearCrew(jid, sender)
      if (rand(1, 100) <= chance) {
        const loot = payCrew(jid, crewIds, r, 1, 1)
        return reply(
          box('✅ ROBO EXITOSO', [
            `${r.emoji} ${r.name}`,
            `🎯 ${chance}%${maxWanted > 0 ? ` (🚨 -${maxWanted * CONFIG.wantedPenaltyPerStar}% por policía buscándote)` : ''}`,
            `🔋 -${need} energía`,
            ...loot,
            ...(skipped.length ? ['', '⚠️ Quedaron afuera:', ...skipped.map((x) => `🚫 ${x}`)] : [])
          ]),
          { mentions: [...crewIds, ...crewMentions] }
        )
      }
      const f = {
        jid,
        leader: sender,
        members: crewIds,
        r,
        vehId: u.travelVeh,
        fightChance: clamp(30 + (bestPower - r.minPower) * 6 + (crewIds.length - 1) * 5 - maxWanted * 4, 15, 85),
        escapeChance: clamp(20 + Math.round(Math.max(0, (v ? v.speed : 1) - 0.8) * 5) - maxWanted * 4, 15, 85)
      }
      saveDB()
      startFight(sock, jid, f)
      return reply(
        box('🚨 ¡LLEGÓ LA POLICÍA!', [
          ...(maxWanted > 0 ? [`🚨 Te estaban buscando (${'⭐'.repeat(maxWanted)}): más alerta policial`] : []),
          `⏱️ Tenés *${CONFIG.policeWindow / 1000}s*: /disparar · /huir · /rendirse`,
          `🔫 Disparar (~${f.fightChance}%) · 🏃 Huir (~${f.escapeChance}%) · 🏳️ Rendirse`
        ]),
        { mentions: crewIds }
      )
    }

    case 'disparar':
    case 'combatir':
    case 'pelear':
    case 'fight':
    case 'huir':
    case 'run':
    case 'rendirse':
    case 'surrender': {
      const sk = scopeKey(jid)
      const isShootCmd = ['disparar', 'combatir', 'pelear', 'fight'].includes(cmd)

      const f = policeFights.get(`${sk}|${sender}`)
      if (!f) return reply('🚓 Ahora no tenés policía encima.')
      endFight(f)
      const action = isShootCmd
        ? 'disparar'
        : ['huir', 'run'].includes(cmd)
          ? 'huir'
          : 'rendirse'
      let title, lines
      if (action === 'disparar') {
        if (rand(1, 100) <= f.fightChance) {
          title = '🔫 ¡GANARON!'
          lines = payCrew(jid, f.members, f.r, 0.5, 2)
        } else {
          title = '💀 LES DISPARARON'
          lines = arrestCrew(f, { shot: true })
        }
      } else if (action === 'huir') {
        if (rand(1, 100) <= f.escapeChance) {
          title = '🏃 ¡ESCAPARON!'
          const starList = []
          for (const id of f.members) {
            const mu = getUser(jid, id)
            const st = addWanted(mu, 1)
            goHome(mu)
            starList.push(`${tag(id)}: ${'⭐'.repeat(st)}`)
          }
          lines = ['💨 Volvieron a casa sin botín.', `🚨 La policía los sigue buscando: ${starList.join(' · ')}`]
          saveDB()
        } else {
          title = '🚨 LOS AGARRARON'
          lines = arrestCrew(f)
        }
      } else {
        title = '🏳️ SE ENTREGARON'
        lines = arrestCrew(f, { mild: true })
      }
      return reply(box(title, lines), { mentions: f.members })
    }

    case 'ircf':
    case 'irconamigos':
    case 'crew': {
      const sk = scopeKey(jid)
      const u = getUser(jid, sender)
      if (policeFights.has(`${sk}|${sender}`)) return reply('🚓 Respondé: */disparar* · */huir* · */rendirse*')
      const rawMentions = [...(ctx.mentionedJid || []), ...(quotedSender ? [quotedSender] : [])]
      const friends = []
      const seenKeys = new Set([senderNum, CONFIG.botCountsAsPerson ? '' : jidKey(botJid)].filter(Boolean))
      for (const rawId of rawMentions) {
        const id = resolveUserJid(rawId)
        const key = jidKey(id)
        if (!id || id === sender || isBotAccount(id)) continue
        if (key && seenKeys.has(key)) continue
        if (key) seenKeys.add(key)
        if (!friends.includes(id)) friends.push(id)
        if (friends.length >= CONFIG.maxCrew) break
      }
      const { dest, vehNum, list } = parseTripArgs(args)
      if (list) return reply(ambiguousBox(list, 'ircf @amigos'))
      if (!friends.length || !(dest > 0))
        return reply('🤝 Uso: */ircf @a1 @a2 @a3 @a4 <#robo> [coche <#>]* · Ej: */ircf @juan @pedro 3 coche 1*')
      const r = ROBBERIES[dest - 1]
      if (!r) return reply(`❌ No existe el robo #${dest}`)
      if (!hasEnergy(jid, u, r)) {
        saveDB()
        return reply(energyMsg(jid, u, r))
      }
      let veh = null
      if (vehNum !== null) {
        const vid = u.vehicles[vehNum - 1]
        if (!(vehNum > 0) || !vid) return reply(`❌ No tenés el vehículo #${vehNum}`)
        veh = VEHICLE_BY_ID.get(vid)
      }
      clearCrew(jid, sender)
      leaveCrew(jid, sender)
      const trip = startTrip(sock, jid, m, sender, u, r, veh)
      crews.set(`${sk}|${sender}`, new Set())
      const expires = Date.now() + CONFIG.inviteWindow
      for (const id of friends) {
        invites.set(`${sk}|${id}`, { leader: sender, r: r.id, vehId: veh ? veh.id : null, expires })
      }
      return reply(
        box('🤝 IR CON AMIGOS', [
          `${r.emoji} #${r.id} ${r.name}`,
          `📍 ${r.place} · 📏 ${r.dist} km`,
          veh ? `${veh.emoji} ${veh.name} (⚡x${veh.speed})` : '🚶 A pie',
          `⏱️ Llegan en ${timeLeft(trip.secs * 1000)}`,
          '',
          `📨 Invitados (${friends.length}/${CONFIG.maxCrew}): ${friends.map(tag).join(' ')}`,
          `👉 Escriban /aceptar (${CONFIG.inviteWindow / 1000}s)`,
          `👑 Solo ${tag(sender)} usa */robar ${r.id}*`
        ]),
        { mentions: [sender, ...friends] }
      )
    }

    case 'aceptar':
    case 'unirme':
    case 'join': {
      const sk = scopeKey(jid)
      const u = getUser(jid, sender)
      const myInvKey = `${sk}|${sender}`
      const foundEntry =
        invites.has(myInvKey)
          ? [myInvKey, invites.get(myInvKey)]
          : [...invites.entries()].find(([k]) => k.startsWith(`${sk}|`) && jidKey(k.split('|')[1]) === senderNum)
      const inv = foundEntry?.[1]
      if (!inv || Date.now() > inv.expires) {
        if (foundEntry) invites.delete(foundEntry[0])
        return reply('🤝 No tenés invitaciones pendientes en este grupo.')
      }
      if (policeFights.has(myInvKey)) return reply('🚓 Respondé: */disparar* · */huir* · */rendirse*')
      const leaderCanon = resolveUserJid(inv.leader)
      const lu = getUser(jid, leaderCanon)
      const r = ROBBERIES[inv.r - 1]
      if (!r || lu.loc !== r.id || !crews.has(`${sk}|${leaderCanon}`)) {
        invites.delete(foundEntry[0])
        return reply('😕 Tu amigo cambió de destino o ya empezó.')
      }
      if (!hasEnergy(jid, u, r)) {
        saveDB()
        return reply(energyMsg(jid, u, r))
      }
      clearCrew(jid, sender)
      leaveCrew(jid, sender)
      const veh = inv.vehId ? VEHICLE_BY_ID.get(inv.vehId) : null
      crews.get(`${sk}|${leaderCanon}`)?.add(sender)
      crewLeader.set(myInvKey, leaderCanon)
      startTrip(sock, jid, m, sender, u, r, veh, lu.arriveAt, true)
      invites.delete(foundEntry[0])
      const left = lu.arriveAt - Date.now()
      return reply(
        box('🤝 TE SUMASTE', [
          `${r.emoji} #${r.id} ${r.name}`,
          left > 0 ? `⏱️ Llegan en ${timeLeft(left)}` : '📍 Ya llegaron',
          `👑 Esperá a que ${tag(leaderCanon)} use */robar ${r.id}*`
        ]),
        { mentions: [leaderCanon] }
      )
    }

    case 'pay':
    case 'pagar':
    case 'dar': {
      const to = resolveUserJid(mentioned[0] || quotedSender)
      const amtArg = args.find((a) => !a.startsWith('@') && (/^(all|todo|todos)$/i.test(a) || /\d/.test(a)))
      const u = getUser(jid, sender)
      if (!to || !amtArg)
        return reply(
          box('💸 PAY', [
            'Uso: /pay @persona <cantidad|all>',
            'Ej: /pay @juan 500',
            'Ej: /pay @juan all',
            'Ej: respondé a su mensaje con /pay 500',
            '',
            `💵 Mano: ${fmt(u.money)}`
          ])
        )
      if (to === sender) return reply('😅 No podés pagarte a vos mismo.')
      const amount = parseAmount(amtArg, u.money)
      if (!amount || amount <= 0) return reply('💸 Cantidad inválida. Ej: */pay @juan 500*')
      if (amount > u.money)
        return reply(
          `💸 No tenés tanto en mano (${fmt(u.money)}).` +
            (u.bank > 0 ? `\n💡 Sacá del banco con */withdraw ${Math.min(u.bank, amount - u.money)}*` : '')
        )
      const rcv = getUser(jid, to)
      u.money -= amount
      rcv.money += amount
      saveDB()
      const lines = [
        `📤 ${tag(sender)} ➜ ${tag(to)}`,
        `💰 ${fmt(amount)}`,
        `💵 Te quedan: ${fmt(u.money)}`,
        `📥 ${tag(to)} ahora tiene: ${fmt(rcv.money)} en mano`
      ]
      if (to.endsWith('@lid'))
        lines.push('', '⏳ Todavía no identifiqué su cuenta: la plata queda guardada y la ve cuando use un comando (ej: /bal).')
      return reply(box('💸 PAGO', lines), { mentions: [sender, to] })
    }

    case 'addmoney': {
      if (!isOwner) return reply('🚫 Solo dueño.')
      const amount = parseInt((args.find((a) => /^-?\d+$/.test(a)) || '').replace(/[^\d-]/g, ''), 10)
      if (!amount || amount <= 0) return reply('💰 Uso: */addmoney @persona <cantidad>* · Ej: */addmoney @juan 500*')
      const u = getUser(jid, target)
      u.money += amount
      saveDB()
      return reply(
        box('👑 DINERO AGREGADO', [`👤 ${tag(target)}`, `➕ ${fmt(amount)}`, `💰 Saldo: ${fmt(u.money)}`]),
        { mentions: [target] }
      )
    }

    case 'top':
    case 'ranking': {
      if (!isGroup) return reply('👥 Solo en grupos.')
      const gMeta = await getGroupMeta(sock, jid, true)
      if (!gMeta) return reply('⚠️ No pude leer los miembros del grupo. Probá de nuevo.')
      const groupMembers = new Set()
      for (const p of gMeta.participants) {
        const canon = participantJid(p)
        if (canon && !isBotAccount(canon)) groupMembers.add(canon)
      }
      const merged = new Map()
      for (const [rawId, u] of Object.entries(getGroupUsers(jid))) {
        const id = resolveUserJid(rawId)
        if (!groupMembers.has(id)) continue
        merged.set(id, (merged.get(id) || 0) + (u.money || 0) + (u.bank || 0))
      }
      const list = [...merged.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10)
      if (!list.length) return reply('🏆 Nadie del grupo figura aún.')
      const medals = ['🥇', '🥈', '🥉']
      return reply(
        box(
          '🏆 TOP DEL GRUPO',
          list.map(([id, total], i) => `${medals[i] || `${i + 1}.`} ${tag(id)} ➜ ${fmt(total)}`)
        ),
        { mentions: list.map(([id]) => id) }
      )
    }

    case 'blackjack':
    case 'bj': {
      const key = `${jid}|${sender}`
      if (bjGames.has(key)) return reply('🃏 Ya tenés partida. Usá */pedir* o */plantarse*')
      const u = getUser(jid, sender)
      const bet = parseAmount(args[0], u.money)
      if (!bet || bet < CONFIG.minBet || bet > u.money)
        return reply(`🃏 Uso: */bj <cantidad>* · Ej: */bj 100* · Mín: ${fmt(CONFIG.minBet)} · Saldo: ${fmt(u.money)}`)
      u.money -= bet
      saveDB()
      const deck = newDeck()
      const g = {
        bet,
        deck,
        player: [deck.pop(), deck.pop()],
        dealer: [deck.pop(), deck.pop()]
      }
      if (handValue(g.player) === 21) {
        const win = handValue(g.dealer) === 21 ? bet : Math.floor(bet * 2.5)
        u.money += win
        saveDB()
        return reply(bjBoard(g, false, `🔥 Blackjack · 🏦 Saldo: ${fmt(u.money)}`))
      }
      g.timer = setTimeout(() => bjGames.delete(key), 5 * 60 * 1000)
      bjGames.set(key, g)
      return reply(bjBoard(g, true, '👉 */pedir* · */plantarse*'))
    }

    case 'pedir':
    case 'hit': {
      const key = `${jid}|${sender}`
      const g = bjGames.get(key)
      if (!g) return reply('🃏 Sin partida.')
      const u = getUser(jid, sender)
      g.player.push(g.deck.pop())
      const p = handValue(g.player)
      if (p > 21) {
        clearTimeout(g.timer)
        bjGames.delete(key)
        return reply(bjBoard(g, false, `💥 Pasaste de 21 · 💀 -${fmt(g.bet)}`))
      }
      if (p === 21) return reply(bjResolve(key, g, u))
      return reply(bjBoard(g, true, '👉 */pedir* · */plantarse*'))
    }

    case 'plantarse':
    case 'stand': {
      const key = `${jid}|${sender}`
      const g = bjGames.get(key)
      if (!g) return reply('🃏 Sin partida.')
      return reply(bjResolve(key, g, getUser(jid, sender)))
    }

    // ───────────── 🌐 INTERNET (APIs públicas sin clave) ─────────────
    case 'clima':
    case 'weather': {
      const city = args.join(' ').trim()
      if (!city) return reply('🌤️ Uso: */clima <ciudad>* · Ej: */clima Córdoba*')
      if (apiLimited(sender)) return reply('⏳ Esperá unos segundos entre consultas.')
      try {
        const d = await fetchJson(`https://wttr.in/${encodeURIComponent(city)}?format=j1&lang=es`)
        const c = d.current_condition?.[0]
        if (!c) return reply('❌ No encontré esa ciudad. Ej: */clima Rosario*')
        const area = d.nearest_area?.[0]
        const place = [area?.areaName?.[0]?.value, area?.country?.[0]?.value].filter(Boolean).join(', ') || city
        const desc = c.lang_es?.[0]?.value || c.weatherDesc?.[0]?.value || ''
        const days = (d.weather || [])
          .slice(0, 3)
          .map((w, i) => `${['Hoy', 'Mañana', 'Pasado'][i]}: ${w.mintempC}° a ${w.maxtempC}°C`)
        return reply(
          box('🌤️ CLIMA', [
            `📍 ${place}`,
            `🌡️ ${c.temp_C}°C (sensación ${c.FeelsLikeC}°C) · ${desc}`,
            `💧 Humedad: ${c.humidity}% · 💨 Viento: ${c.windspeedKmph} km/h`,
            '',
            ...days
          ])
        )
      } catch {
        return reply('⚠️ No pude consultar el clima ahora. Probá de nuevo en un rato.')
      }
    }

    case 'wiki':
    case 'wikipedia':
    case 'buscar': {
      const q = args.join(' ').trim()
      if (!q) return reply('📚 Uso: */wiki <tema>* · Ej: */wiki Diego Maradona*')
      if (apiLimited(sender)) return reply('⏳ Esperá unos segundos entre consultas.')
      try {
        const found = await fetchJson(
          `https://es.wikipedia.org/w/api.php?action=opensearch&search=${encodeURIComponent(q)}&limit=1&namespace=0&format=json`
        )
        const title = found?.[1]?.[0]
        if (!title) return reply('❌ No encontré nada en Wikipedia. Probá con otras palabras.')
        const s = await fetchJson(`https://es.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`)
        const caption = `📚 *${s.title || title}*\n\n${cut(s.extract || 'Sin resumen disponible.', 700)}\n\n🔗 ${s.content_urls?.desktop?.page || ''}`
        if (s.thumbnail?.source) {
          try {
            return await sock.sendMessage(jid, { image: { url: s.thumbnail.source }, caption }, { quoted: m })
          } catch {}
        }
        return reply(caption)
      } catch {
        return reply('⚠️ No pude consultar Wikipedia ahora. Probá de nuevo en un rato.')
      }
    }

    case 'dolar':
    case 'dólar': {
      if (apiLimited(sender)) return reply('⏳ Esperá unos segundos entre consultas.')
      try {
        const arr = await fetchJson('https://dolarapi.com/v1/dolares')
        if (!Array.isArray(arr) || !arr.length) throw new Error('sin datos')
        const lines = arr.map((x) => `💵 ${x.nombre}: compra $${num2(x.compra)} · venta $${num2(x.venta)}`)
        const when = arr[0].fechaActualizacion
          ? new Date(arr[0].fechaActualizacion).toLocaleString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires' })
          : null
        return reply(box('💵 DÓLAR (ARS)', [...lines, ...(when ? ['', `🕒 ${when}`] : [])]))
      } catch {
        return reply('⚠️ No pude consultar el dólar ahora. Probá de nuevo en un rato.')
      }
    }

    case 'cambio':
    case 'convertir': {
      const amt = parseFloat(String(args[0] || '').replace(',', '.'))
      const from = (args[1] || '').toUpperCase()
      const to = (args[2] || '').toUpperCase()
      if (!(amt > 0) || from.length !== 3 || to.length !== 3)
        return reply('💱 Uso: */cambio <monto> <de> <a>* · Ej: */cambio 100 usd ars*')
      if (apiLimited(sender)) return reply('⏳ Esperá unos segundos entre consultas.')
      try {
        const d = await fetchJson(`https://open.er-api.com/v6/latest/${from}`)
        const rate = d?.rates?.[to]
        if (!rate) return reply('❌ No encontré esa moneda. Usá códigos como USD, EUR, ARS, BRL.')
        return reply(
          box('💱 CAMBIO', [`${num2(amt)} ${from} = *${num2(amt * rate)} ${to}*`, `📈 1 ${from} = ${num2(rate)} ${to}`])
        )
      } catch {
        return reply('⚠️ No pude consultar el cambio ahora. Probá de nuevo en un rato.')
      }
    }

    case 'cripto':
    case 'crypto': {
      const raw = (args[0] || 'btc').toLowerCase()
      const id = COIN_IDS[raw] || raw
      if (apiLimited(sender)) return reply('⏳ Esperá unos segundos entre consultas.')
      try {
        const d = await fetchJson(
          `https://api.coingecko.com/api/v3/simple/price?ids=${encodeURIComponent(id)}&vs_currencies=usd,ars&include_24hr_change=true`
        )
        const p = d?.[id]
        if (!p) return reply('❌ No encontré esa cripto. Ej: */cripto btc* · */cripto eth*')
        const ch = p.usd_24h_change
        return reply(
          box(`🪙 ${id.toUpperCase()}`, [
            `💵 USD: $${num2(p.usd)}`,
            ...(p.ars ? [`🇦🇷 ARS: $${num2(p.ars)}`] : []),
            ...(typeof ch === 'number' ? [`${ch >= 0 ? '📈' : '📉'} 24 h: ${ch.toFixed(2)}%`] : [])
          ])
        )
      } catch {
        return reply('⚠️ No pude consultar la cripto ahora. Probá de nuevo en un rato.')
      }
    }

    case 'traducir':
    case 'translate':
    case 'tr': {
      const lang = (args[0] || '').toLowerCase()
      let trText = args.slice(1).join(' ').trim()
      if (!trText && ctx.quotedMessage) trText = getText(normalizeMessageContent(ctx.quotedMessage) || {}).trim()
      if (!/^[a-z]{2}(-[a-z]{2})?$/.test(lang) || !trText)
        return reply('🌍 Uso: */traducir <idioma> <texto>* · Ej: */traducir en hola, ¿cómo estás?*\n(o respondé a un mensaje con */traducir en*)')
      if (apiLimited(sender)) return reply('⏳ Esperá unos segundos entre consultas.')
      try {
        const srcLang = lang.startsWith('es') ? 'en' : 'es'
        const d = await fetchJson(
          `https://api.mymemory.translated.net/get?q=${encodeURIComponent(trText.slice(0, 450))}&langpair=${encodeURIComponent(`${srcLang}|${lang}`)}`
        )
        const out = d?.responseData?.translatedText
        if (!out || (d.responseStatus && Number(d.responseStatus) !== 200)) throw new Error('sin traducción')
        return reply(box(`🌍 TRADUCCIÓN → ${lang}`, [out]))
      } catch {
        return reply('⚠️ No pude traducir ahora. Revisá el código del idioma (en, es, pt, fr, it, de...).')
      }
    }

    case 'definir':
    case 'define':
    case 'dic': {
      const word = (args[0] || '').toLowerCase()
      if (!word) return reply('📖 Uso: */definir <palabra>* · Ej: */definir casa*')
      if (apiLimited(sender)) return reply('⏳ Esperá unos segundos entre consultas.')
      try {
        const lines = []
        try {
          const w = await fetchJson(`https://es.wiktionary.org/api/rest_v1/page/definition/${encodeURIComponent(word)}`)
          for (const sec of (w?.es || []).slice(0, 3)) {
            const rawDef = sec.definitions?.[0]?.definition?.replace(/<[^>]+>/g, '').trim()
            if (rawDef) lines.push(`• _${sec.partOfSpeech || 'palabra'}_: ${cut(rawDef, 200)}`)
          }
        } catch {}
        if (!lines.length) {
          const d = await fetchJson(`https://api.dictionaryapi.dev/api/v2/entries/es/${encodeURIComponent(word)}`)
          const e = d?.[0]
          for (const mean of (e?.meanings || []).slice(0, 3)) {
            const def = mean.definitions?.[0]?.definition
            if (def) lines.push(`• _${mean.partOfSpeech || 'palabra'}_: ${cut(def, 200)}`)
          }
        }
        if (!lines.length) return reply('❌ No encontré esa palabra.')
        return reply(box(`📖 ${word}`, lines))
      } catch (e) {
        return reply(e?.status === 404 ? '❌ No encontré esa palabra.' : '⚠️ No pude consultar el diccionario ahora.')
      }
    }

    case 'pokemon':
    case 'pokedex':
    case 'poke': {
      const query = args.join('-').toLowerCase().trim()
      if (!query) return reply('⚡ Uso: */pokemon <nombre o número>* · Ej: */pokemon pikachu* · */pokemon 6*')
      if (apiLimited(sender)) return reply('⏳ Esperá unos segundos entre consultas.')
      try {
        const p = await fetchJson(`https://pokeapi.co/api/v2/pokemon/${encodeURIComponent(query)}`)
        const types = (p.types || []).map((t) => POKE_TYPES_ES[t.type.name] || t.type.name).join(' / ')
        const stats = Object.fromEntries((p.stats || []).map((s) => [s.stat.name, s.base_stat]))
        let desc = ''
        try {
          const sp = await fetchJson(`https://pokeapi.co/api/v2/pokemon-species/${p.id}`)
          const esEntry = (sp.flavor_text_entries || []).find((f) => f.language?.name === 'es')
          if (esEntry?.flavor_text) desc = esEntry.flavor_text.replace(/[\n\f\r]+/g, ' ').trim()
        } catch {}
        const caption = box(`⚡ #${p.id} ${p.name.toUpperCase()}`, [
          `🏷️ Tipo: ${types}`,
          `📏 Altura: ${(p.height / 10).toFixed(1)} m · ⚖️ Peso: ${(p.weight / 10).toFixed(1)} kg`,
          `❤️ HP: ${stats.hp ?? '?'} · ⚔️ Atq: ${stats.attack ?? '?'} · 🛡️ Def: ${stats.defense ?? '?'} · 💨 Vel: ${stats.speed ?? '?'}`,
          ...(desc ? ['', `📖 ${cut(desc, 220)}`] : [])
        ])
        const img = p.sprites?.other?.['official-artwork']?.front_default || p.sprites?.front_default
        if (img) {
          try {
            return await sock.sendMessage(jid, { image: { url: img }, caption }, { quoted: m })
          } catch {}
        }
        return reply(caption)
      } catch (e) {
        return reply(e?.status === 404 ? '❌ No encontré ese Pokémon. Probá con su nombre en inglés o número.' : '⚠️ No pude consultar la Pokédex ahora.')
      }
    }

    case 'anime': {
      const q = args.join(' ').trim()
      if (!q) return reply('🎌 Uso: */anime <nombre>* · Ej: */anime Dragon Ball Z*')
      if (apiLimited(sender)) return reply('⏳ Esperá unos segundos entre consultas.')
      try {
        const d = await fetchJson(`https://api.jikan.moe/v4/anime?q=${encodeURIComponent(q)}&limit=1`)
        const a = d?.data?.[0]
        if (!a) return reply('❌ No encontré ese anime.')
        const syn = a.synopsis ? await translateTextQuick(cut(a.synopsis, 320), 'es') : ''
        const caption = box(`🎌 ${a.title}`, [
          ...(a.title_japanese ? [`🇯🇵 ${a.title_japanese}`] : []),
          `⭐ Puntaje: ${a.score ?? 'N/A'} · 📺 Episodios: ${a.episodes ?? '?'}`,
          `📡 Estado: ${a.status || '?'} · 🎬 Tipo: ${a.type || '?'}`,
          ...(syn ? ['', `📖 ${cut(syn, 350)}`] : [])
        ])
        const img = a.images?.jpg?.large_image_url || a.images?.jpg?.image_url
        if (img) {
          try {
            return await sock.sendMessage(jid, { image: { url: img }, caption }, { quoted: m })
          } catch {}
        }
        return reply(caption)
      } catch {
        return reply('⚠️ No pude consultar MyAnimeList ahora. Probá de nuevo en un rato.')
      }
    }

    case 'pais':
    case 'país':
    case 'country': {
      const q = args.join(' ').trim()
      if (!q) return reply('🌎 Uso: */pais <nombre>* · Ej: */pais Argentina*')
      if (apiLimited(sender)) return reply('⏳ Esperá unos segundos entre consultas.')
      try {
        let arr
        try {
          arr = await fetchJson(`https://restcountries.com/v3.1/translation/${encodeURIComponent(q)}`)
        } catch {
          arr = await fetchJson(`https://restcountries.com/v3.1/name/${encodeURIComponent(q)}`)
        }
        const c = arr?.[0]
        if (!c) return reply('❌ No encontré ese país.')
        const nameEs = c.translations?.spa?.common || c.name?.common || q
        const cap = (c.capital || []).join(', ') || 'Sin dato'
        const pop = c.population ? Number(c.population).toLocaleString('es-AR') : '?'
        const cur = c.currencies
          ? Object.entries(c.currencies)
              .map(([code, info]) => `${info.name} (${code}${info.symbol ? ' ' + info.symbol : ''})`)
              .join(', ')
          : 'Sin dato'
        const langs = c.languages ? Object.values(c.languages).join(', ') : 'Sin dato'
        const caption = box(`🌎 ${nameEs.toUpperCase()}`, [
          `🏛️ Capital: ${cap}`,
          `🗺️ Región: ${c.subregion || c.region || '?'}`,
          `👥 Población: ${pop}`,
          `💵 Moneda: ${cur}`,
          `🗣️ Idioma(s): ${langs}`
        ])
        const flagImg = c.flags?.png
        if (flagImg) {
          try {
            return await sock.sendMessage(jid, { image: { url: flagImg }, caption }, { quoted: m })
          } catch {}
        }
        return reply(caption)
      } catch {
        return reply('❌ No encontré ese país. Probá con otro nombre.')
      }
    }

    case 'libro':
    case 'book': {
      const q = args.join(' ').trim()
      if (!q) return reply('📕 Uso: */libro <título o autor>* · Ej: */libro El Principito*')
      if (apiLimited(sender)) return reply('⏳ Esperá unos segundos entre consultas.')
      try {
        const d = await fetchJson(`https://openlibrary.org/search.json?q=${encodeURIComponent(q)}&limit=1`)
        const b = d?.docs?.[0]
        if (!b) return reply('❌ No encontré ese libro.')
        const authors = (b.author_name || []).slice(0, 3).join(', ') || 'Autor desconocido'
        const caption = box(`📕 ${cut(b.title || q, 60)}`, [
          `✍️ Autor: ${authors}`,
          `📅 Primera publicación: ${b.first_publish_year || '?'}`,
          ...(b.ratings_average ? [`⭐ Valoración: ${Number(b.ratings_average).toFixed(1)}/5`] : [])
        ])
        if (b.cover_i) {
          try {
            return await sock.sendMessage(
              jid,
              { image: { url: `https://covers.openlibrary.org/b/id/${b.cover_i}-L.jpg` }, caption },
              { quoted: m }
            )
          } catch {}
        }
        return reply(caption)
      } catch {
        return reply('⚠️ No pude consultar Open Library ahora. Probá de nuevo.')
      }
    }

    case 'feriados':
    case 'feriado':
    case 'holidays': {
      const cc = (args[0] || 'AR').toUpperCase()
      if (!/^[A-Z]{2}$/.test(cc)) return reply('📅 Uso: */feriados [código país]* · Ej: */feriados AR* · */feriados MX*')
      if (apiLimited(sender)) return reply('⏳ Esperá unos segundos entre consultas.')
      try {
        const list = await fetchJson(`https://date.nager.at/api/v3/NextPublicHolidays/${cc}`)
        if (!Array.isArray(list) || !list.length) return reply(`❌ No encontré feriados para *${cc}*.`)
        const lines = list.slice(0, 7).map((h) => `📌 *${h.date}* — ${h.localName || h.name}`)
        return reply(box(`📅 PRÓXIMOS FERIADOS (${cc})`, lines))
      } catch {
        return reply('⚠️ No pude consultar los feriados ahora. Revisá el código de país (AR, MX, ES, CL, CO, UY...).')
      }
    }

    case 'ip': {
      const host = (args[0] || '').trim().replace(/^https?:\/\//i, '').split('/')[0].split(':')[0]
      if (!host) return reply('🌐 Uso: */ip <ip o dominio>* · Ej: */ip 8.8.8.8*')
      if (apiLimited(sender)) return reply('⏳ Esperá unos segundos entre consultas.')
      try {
        const d = await fetchJson(`http://ip-api.com/json/${encodeURIComponent(host)}?lang=es`)
        if (d?.status !== 'success') return reply('❌ No pude ubicar esa IP o dominio.')
        return reply(
          box(`🌐 INFO DE ${d.query}`, [
            `🏳️ País: ${d.country} (${d.countryCode})`,
            `🏙️ Ciudad: ${d.city}, ${d.regionName}`,
            `📡 Proveedor (ISP): ${d.isp}`,
            `🕒 Zona horaria: ${d.timezone}`
          ])
        )
      } catch {
        return reply('⚠️ No pude consultar esa IP ahora.')
      }
    }

    case 'meme':
    case 'memes': {
      if (apiLimited(sender)) return reply('⏳ Esperá unos segundos entre consultas.')
      try {
        let d
        try {
          d = await fetchJson('https://meme-api.com/gimme/SpanishMeme')
        } catch {
          d = await fetchJson('https://meme-api.com/gimme')
        }
        if (!d?.url) throw new Error('sin meme')
        return await sock.sendMessage(jid, { image: { url: d.url }, caption: `😂 *${d.title || 'Meme'}*` }, { quoted: m })
      } catch {
        return reply('⚠️ No pude traer un meme ahora. Probá de nuevo.')
      }
    }

    case 'chiste':
    case 'joke': {
      if (apiLimited(sender)) return reply('⏳ Esperá unos segundos entre consultas.')
      try {
        const d = await fetchJson('https://v2.jokeapi.dev/joke/Any?lang=es&blacklistFlags=nsfw,racist,sexist')
        const lines = d.type === 'twopart' ? [d.setup, '', `👉 ${d.delivery}`] : [d.joke]
        if (!lines[0]) throw new Error('sin chiste')
        return reply(box('🤣 CHISTE', lines))
      } catch {
        return reply('⚠️ No pude traer un chiste ahora. Probá de nuevo.')
      }
    }

    case 'dato':
    case 'curiosidad':
    case 'fact': {
      if (apiLimited(sender)) return reply('⏳ Esperá unos segundos entre consultas.')
      try {
        const d = await fetchJson('https://uselessfacts.jsph.pl/api/v2/facts/random?language=en')
        if (!d?.text) throw new Error('sin dato')
        const esFact = await translateTextQuick(d.text, 'es')
        return reply(box('🧠 DATO CURIOSO', [esFact]))
      } catch {
        return reply('⚠️ No pude traer un dato curioso ahora. Probá de nuevo.')
      }
    }

    case 'consejo':
    case 'advice': {
      if (apiLimited(sender)) return reply('⏳ Esperá unos segundos entre consultas.')
      try {
        const d = await fetchJson('https://api.adviceslip.com/advice')
        const raw = d?.slip?.advice
        if (!raw) throw new Error('sin consejo')
        const esAdvice = await translateTextQuick(raw, 'es')
        return reply(box('💡 CONSEJO', [esAdvice]))
      } catch {
        return reply('⚠️ No pude traer un consejo ahora. Probá de nuevo.')
      }
    }

    case 'qr': {
      const qrText = args.join(' ').trim()
      if (!qrText) return reply('🔳 Uso: */qr <texto o link>* · Ej: */qr https://google.com*')
      if (apiLimited(sender)) return reply('⏳ Esperá unos segundos entre consultas.')
      try {
        const url = `https://api.qrserver.com/v1/create-qr-code/?size=500x500&margin=10&data=${encodeURIComponent(qrText.slice(0, 500))}`
        return await sock.sendMessage(jid, { image: { url }, caption: '🔳 Tu código QR' }, { quoted: m })
      } catch {
        return reply('⚠️ No pude generar el QR ahora. Probá de nuevo.')
      }
    }

    case 'perro':
    case 'dog': {
      if (apiLimited(sender)) return reply('⏳ Esperá unos segundos entre consultas.')
      try {
        const d = await fetchJson('https://dog.ceo/api/breeds/image/random')
        return await sock.sendMessage(jid, { image: { url: d.message }, caption: '🐶 ¡Guau!' }, { quoted: m })
      } catch {
        return reply('⚠️ No pude traer un perrito ahora. Probá de nuevo.')
      }
    }

    case 'gato':
    case 'cat': {
      if (apiLimited(sender)) return reply('⏳ Esperá unos segundos entre consultas.')
      try {
        const d = await fetchJson('https://api.thecatapi.com/v1/images/search')
        return await sock.sendMessage(jid, { image: { url: d[0].url }, caption: '🐱 ¡Miau!' }, { quoted: m })
      } catch {
        return reply('⚠️ No pude traer un gatito ahora. Probá de nuevo.')
      }
    }

    case 'coctel':
    case 'cocktail':
    case 'trago': {
      const q = args.join(' ').trim()
      if (!q) return reply('🍹 Uso: */coctel <nombre>* · Ej: */coctel margarita*')
      if (apiLimited(sender)) return reply('⏳ Esperá unos segundos entre consultas.')
      try {
        const d = await fetchJson(`https://www.thecocktaildb.com/api/json/v1/1/search.php?s=${encodeURIComponent(q)}`)
        const c = d?.drinks?.[0]
        if (!c) return reply('❌ No encontré ese cóctel (probá el nombre en inglés, ej: mojito).')
        const ings = []
        for (let i = 1; i <= 15; i++) {
          if (c[`strIngredient${i}`]) ings.push(`• ${(c[`strMeasure${i}`] || '').trim()} ${c[`strIngredient${i}`]}`.replace('•  ', '• '))
        }
        const how = c.strInstructionsES || (await translateTextQuick(cut(c.strInstructions || '', 400), 'es'))
        const caption = box(`🍹 ${c.strDrink}`, [
          `🏷️ ${c.strCategory || '?'} · ${c.strAlcoholic || ''}`,
          `🥃 Vaso: ${c.strGlass || '?'}`,
          '',
          ...ings,
          '',
          `📖 ${cut(how, 450)}`
        ])
        if (c.strDrinkThumb) {
          try {
            return await sock.sendMessage(jid, { image: { url: c.strDrinkThumb }, caption }, { quoted: m })
          } catch {}
        }
        return reply(caption)
      } catch {
        return reply('⚠️ No pude consultar cócteles ahora. Probá de nuevo en un rato.')
      }
    }

    case 'comida':
    case 'receta':
    case 'meal': {
      const q = args.join(' ').trim()
      if (apiLimited(sender)) return reply('⏳ Esperá unos segundos entre consultas.')
      try {
        const d = await fetchJson(
          q
            ? `https://www.themealdb.com/api/json/v1/1/search.php?s=${encodeURIComponent(q)}`
            : 'https://www.themealdb.com/api/json/v1/1/random.php'
        )
        const x = d?.meals?.[0]
        if (!x) return reply('❌ No encontré ese plato (probá el nombre en inglés, ej: chicken).')
        const ings = []
        for (let i = 1; i <= 20; i++) {
          if (x[`strIngredient${i}`]?.trim()) ings.push(`• ${(x[`strMeasure${i}`] || '').trim()} ${x[`strIngredient${i}`]}`.replace('•  ', '• '))
        }
        const how = await translateTextQuick(cut(x.strInstructions || '', 420), 'es')
        const caption = box(`🍽️ ${x.strMeal}`, [
          `🏷️ ${x.strCategory || '?'} · 🌍 ${x.strArea || '?'}`,
          '',
          ...ings.slice(0, 12),
          ...(ings.length > 12 ? [`… y ${ings.length - 12} más`] : []),
          '',
          `📖 ${cut(how, 450)}`
        ])
        if (x.strMealThumb) {
          try {
            return await sock.sendMessage(jid, { image: { url: x.strMealThumb }, caption }, { quoted: m })
          } catch {}
        }
        return reply(caption)
      } catch {
        return reply('⚠️ No pude consultar recetas ahora. Probá de nuevo en un rato.')
      }
    }

    case 'rickmorty':
    case 'rym':
    case 'rick': {
      const q = args.join(' ').trim()
      if (!q) return reply('🛸 Uso: */rickmorty <personaje>* · Ej: */rickmorty morty*')
      if (apiLimited(sender)) return reply('⏳ Esperá unos segundos entre consultas.')
      try {
        const d = await fetchJson(`https://rickandmortyapi.com/api/character/?name=${encodeURIComponent(q)}`)
        const c = d?.results?.[0]
        if (!c) return reply('❌ No encontré ese personaje.')
        const st = { Alive: 'Vivo', Dead: 'Muerto', unknown: 'Desconocido' }[c.status] || c.status
        const gen = { Male: 'Masculino', Female: 'Femenino', Genderless: 'Sin género', unknown: 'Desconocido' }[c.gender] || c.gender
        const caption = box(`🛸 ${c.name}`, [
          `❤️‍🔥 Estado: ${st}`,
          `🧬 Especie: ${c.species}${c.type ? ` (${c.type})` : ''}`,
          `⚧️ Género: ${gen}`,
          `🌍 Origen: ${c.origin?.name || '?'}`,
          `📍 Última ubicación: ${c.location?.name || '?'}`,
          `📺 Aparece en ${c.episode?.length || 0} episodios`,
          ...(d.results.length > 1 ? ['', `🔎 Hay ${d.info?.count || d.results.length} resultados, este es el primero`] : [])
        ])
        if (c.image) {
          try {
            return await sock.sendMessage(jid, { image: { url: c.image }, caption }, { quoted: m })
          } catch {}
        }
        return reply(caption)
      } catch (e) {
        return reply(e?.status === 404 ? '❌ No encontré ese personaje.' : '⚠️ No pude consultar la API ahora.')
      }
    }

    case 'iss':
    case 'estacionespacial': {
      if (apiLimited(sender)) return reply('⏳ Esperá unos segundos entre consultas.')
      try {
        const d = await fetchJson('https://api.wheretheiss.at/v1/satellites/25544')
        const vis = { daylight: 'Iluminada por el sol', eclipsed: 'En la sombra de la Tierra', visible: 'Visible' }[d.visibility] || d.visibility
        return reply(
          box('🛰️ ESTACIÓN ESPACIAL (ISS)', [
            `🌐 Lat: ${num2(d.latitude)}° · Lon: ${num2(d.longitude)}°`,
            `📏 Altura: ${num2(d.altitude)} km`,
            `🚀 Velocidad: ${num2(d.velocity)} km/h`,
            `☀️ ${vis}`,
            `🗺️ https://maps.google.com/?q=${d.latitude},${d.longitude}`
          ])
        )
      } catch {
        return reply('⚠️ No pude ubicar la ISS ahora. Probá de nuevo en un rato.')
      }
    }

    case 'sismos':
    case 'terremotos':
    case 'temblores': {
      if (apiLimited(sender)) return reply('⏳ Esperá unos segundos entre consultas.')
      try {
        const d = await fetchJson('https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_day.geojson', { timeout: 12000 })
        const feats = (d?.features || []).slice(0, 7)
        if (!feats.length) return reply('🌍 No hubo sismos de magnitud 4.5+ en las últimas 24 horas.')
        const lines = feats.map((f) => {
          const hora = new Date(f.properties.time).toLocaleTimeString('es-AR', {
            hour: '2-digit',
            minute: '2-digit',
            timeZone: 'America/Argentina/Buenos_Aires'
          })
          return `🌋 *M${Number(f.properties.mag).toFixed(1)}* · ${cut(f.properties.place || '?', 45)} · ${hora}`
        })
        return reply(box('🌍 SISMOS (últimas 24 h, M4.5+)', [...lines, '', `📊 Total en el mundo: ${d.metadata?.count ?? feats.length}`]))
      } catch {
        return reply('⚠️ No pude consultar los sismos ahora. Probá de nuevo en un rato.')
      }
    }

    case 'musica':
    case 'música':
    case 'cancion':
    case 'canción':
    case 'itunes': {
      const q = args.join(' ').trim()
      if (!q) return reply('🎵 Uso: */musica <canción o artista>* · Ej: */musica queen bohemian*')
      if (apiLimited(sender)) return reply('⏳ Esperá unos segundos entre consultas.')
      try {
        const d = await fetchJson(`https://itunes.apple.com/search?term=${encodeURIComponent(q)}&media=music&entity=song&limit=1`)
        const t = d?.results?.[0]
        if (!t) return reply('❌ No encontré esa canción.')
        const secs = Math.round((t.trackTimeMillis || 0) / 1000)
        const caption = box(`🎵 ${cut(t.trackName, 50)}`, [
          `🎤 ${t.artistName}`,
          `💿 ${t.collectionName || 'Sencillo'}`,
          `🏷️ ${t.primaryGenreName || '?'} · 📅 ${(t.releaseDate || '').slice(0, 4) || '?'}`,
          ...(secs ? [`⏱️ ${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`] : []),
          ...(t.trackViewUrl ? ['', `🔗 ${t.trackViewUrl}`] : [])
        ])
        const art = (t.artworkUrl100 || '').replace('100x100', '600x600')
        if (art) {
          try {
            await sock.sendMessage(jid, { image: { url: art }, caption }, { quoted: m })
          } catch {
            await reply(caption)
          }
        } else await reply(caption)
        if (t.previewUrl) {
          try {
            await sock.sendMessage(jid, { audio: { url: t.previewUrl }, mimetype: 'audio/mp4' }, { quoted: m })
          } catch {}
        }
        return
      } catch {
        return reply('⚠️ No pude consultar música ahora. Probá de nuevo en un rato.')
      }
    }

    case 'cp':
    case 'codigopostal':
    case 'zip': {
      const cc = (args[0] || '').toLowerCase()
      const zip = (args[1] || '').trim()
      if (!/^[a-z]{2}$/.test(cc) || !zip) return reply('📮 Uso: */cp <país> <código postal>* · Ej: */cp ar 5000* · */cp us 90210*')
      if (apiLimited(sender)) return reply('⏳ Esperá unos segundos entre consultas.')
      try {
        const d = await fetchJson(`https://api.zippopotam.us/${encodeURIComponent(cc)}/${encodeURIComponent(zip)}`)
        const pl = d?.places || []
        if (!pl.length) return reply('❌ No encontré ese código postal.')
        return reply(
          box(`📮 ${d['post code']} · ${d.country}`, [
            ...pl.slice(0, 5).map((x) => `📍 ${x['place name']}, ${x.state}`),
            ...(pl.length > 5 ? [`… y ${pl.length - 5} lugares más`] : []),
            '',
            `🗺️ https://maps.google.com/?q=${pl[0].latitude},${pl[0].longitude}`
          ])
        )
      } catch (e) {
        return reply(e?.status === 404 ? '❌ No encontré ese código postal.' : '⚠️ No pude consultar el código postal ahora.')
      }
    }

    case 'nombre':
    case 'name': {
      const nm = (args[0] || '').trim()
      if (!nm) return reply('🔮 Uso: */nombre <nombre>* · Ej: */nombre Lucía*')
      if (apiLimited(sender)) return reply('⏳ Esperá unos segundos entre consultas.')
      try {
        const [a, g, n] = await Promise.allSettled([
          fetchJson(`https://api.agify.io?name=${encodeURIComponent(nm)}`),
          fetchJson(`https://api.genderize.io?name=${encodeURIComponent(nm)}`),
          fetchJson(`https://api.nationalize.io?name=${encodeURIComponent(nm)}`)
        ])
        const age = a.status === 'fulfilled' ? a.value?.age : null
        const gen = g.status === 'fulfilled' ? g.value : null
        const countries = n.status === 'fulfilled' ? (n.value?.country || []).slice(0, 3) : []
        if (!age && !gen?.gender && !countries.length) return reply('❌ No tengo datos de ese nombre.')
        const dn = new Intl.DisplayNames(['es'], { type: 'region' })
        const regionName = (c) => {
          try {
            return dn.of(c)
          } catch {
            return c
          }
        }
        return reply(
          box(`🔮 ${nm.toUpperCase()}`, [
            ...(age ? [`🎂 Edad promedio de quienes se llaman así: ~${age} años`] : []),
            ...(gen?.gender
              ? [`⚧️ ${gen.gender === 'female' ? 'Nombre femenino' : 'Nombre masculino'} (${Math.round((gen.probability || 0) * 100)}%)`]
              : []),
            ...(countries.length
              ? [`🌍 Países más probables: ${countries.map((c) => `${regionName(c.country_id)} ${Math.round(c.probability * 100)}%`).join(' · ')}`]
              : []),
            '',
            '_Son estadísticas, no verdades absolutas_ 😉'
          ])
        )
      } catch {
        return reply('⚠️ No pude consultar ese nombre ahora. Probá de nuevo.')
      }
    }

    case 'numero':
    case 'número':
    case 'number': {
      const raw = (args[0] || '').trim()
      const n = raw ? parseInt(raw, 10) : null
      if (raw && !Number.isFinite(n)) return reply('🔢 Uso: */numero [n]* · Ej: */numero 42* (sin número = al azar)')
      if (apiLimited(sender)) return reply('⏳ Esperá unos segundos entre consultas.')
      try {
        const d = await fetchJson(`http://numbersapi.com/${n ?? 'random'}/trivia?json`)
        if (!d?.text) throw new Error('sin dato')
        return reply(box(`🔢 NÚMERO ${d.number ?? n}`, [await translateTextQuick(d.text, 'es')]))
      } catch {
        return reply('⚠️ No pude traer el dato del número ahora. Probá de nuevo.')
      }
    }

    case 'sol':
    case 'amanecer':
    case 'atardecer': {
      const city = args.join(' ').trim()
      if (!city) return reply('🌅 Uso: */sol <ciudad>* · Ej: */sol Córdoba*')
      if (apiLimited(sender)) return reply('⏳ Esperá unos segundos entre consultas.')
      try {
        const geo = await fetchJson(
          `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1&language=es`
        )
        const p = geo?.results?.[0]
        if (!p) return reply('❌ No encontré esa ciudad.')
        const w = await fetchJson(
          `https://api.open-meteo.com/v1/forecast?latitude=${p.latitude}&longitude=${p.longitude}&daily=sunrise,sunset&timezone=auto&forecast_days=1`
        )
        const rise = w?.daily?.sunrise?.[0]?.split('T')[1]
        const set = w?.daily?.sunset?.[0]?.split('T')[1]
        if (!rise || !set) throw new Error('sin datos')
        return reply(
          box('🌅 SOL HOY', [
            `📍 ${[p.name, p.admin1, p.country].filter(Boolean).join(', ')}`,
            `🌄 Amanecer: ${rise}`,
            `🌇 Atardecer: ${set}`,
            `🕒 Hora local de esa ciudad (${w.timezone})`
          ])
        )
      } catch {
        return reply('⚠️ No pude consultar el sol ahora. Probá de nuevo en un rato.')
      }
    }

    case 'frase':
    case 'quote':
    case 'cita': {
      if (apiLimited(sender)) return reply('⏳ Esperá unos segundos entre consultas.')
      try {
        const d = await fetchJson('https://zenquotes.io/api/random')
        const q = d?.[0]
        if (!q?.q) throw new Error('sin frase')
        return reply(box('✨ FRASE', [`_${await translateTextQuick(q.q, 'es')}_`, '', `— ${q.a}`]))
      } catch {
        return reply('⚠️ No pude traer una frase ahora. Probá de nuevo.')
      }
    }

    case 'producto':
    case 'barcode':
    case 'codigo': {
      const code = (args[0] || '').replace(/\D/g, '')
      if (code.length < 8) return reply('🛒 Uso: */producto <código de barras>* · Ej: */producto 7790070410120*')
      if (apiLimited(sender)) return reply('⏳ Esperá unos segundos entre consultas.')
      try {
        const d = await fetchJson(
          `https://world.openfoodfacts.org/api/v2/product/${code}.json?fields=product_name,brands,quantity,nutriscore_grade,nutriments,image_front_url`
        )
        const x = d?.product
        if (d?.status !== 1 || !x) return reply('❌ No encontré ese producto en Open Food Facts.')
        const kcal = x.nutriments?.['energy-kcal_100g']
        const caption = box(`🛒 ${cut(x.product_name || 'Producto', 50)}`, [
          `🏷️ Marca: ${x.brands || '?'}`,
          `📦 Cantidad: ${x.quantity || '?'}`,
          ...(x.nutriscore_grade ? [`🥗 Nutri-Score: ${String(x.nutriscore_grade).toUpperCase()}`] : []),
          ...(typeof kcal === 'number' ? [`🔥 ${num2(kcal)} kcal cada 100 g`] : []),
          ...(typeof x.nutriments?.sugars_100g === 'number' ? [`🍬 Azúcares: ${num2(x.nutriments.sugars_100g)} g`] : []),
          ...(typeof x.nutriments?.salt_100g === 'number' ? [`🧂 Sal: ${num2(x.nutriments.salt_100g)} g`] : [])
        ])
        if (x.image_front_url) {
          try {
            return await sock.sendMessage(jid, { image: { url: x.image_front_url }, caption }, { quoted: m })
          } catch {}
        }
        return reply(caption)
      } catch {
        return reply('⚠️ No pude consultar ese producto ahora. Probá de nuevo.')
      }
    }

    case 'diario':
    case 'daily':
    case 'recompensa': {
      const u = getUser(jid, sender)
      const DAY = 24 * 60 * 60 * 1000
      const left = (u.lastDaily || 0) + DAY - Date.now()
      if (left > 0)
        return reply(box('🎁 RECOMPENSA DIARIA', [`⏳ Ya la cobraste hoy.`, `Volvé en *${fmtDur(left)}*`, `🔥 Racha actual: ${u.streak} día${u.streak === 1 ? '' : 's'}`]))
      u.streak = u.lastDaily && Date.now() - u.lastDaily < 2 * DAY ? u.streak + 1 : 1
      const reward = 150 + Math.min(u.streak - 1, 10) * 50
      u.money += reward
      u.lastDaily = Date.now()
      saveDB()
      return reply(
        box('🎁 RECOMPENSA DIARIA', [
          `💰 Cobraste *${fmt(reward)}*`,
          `🔥 Racha: ${u.streak} día${u.streak === 1 ? '' : 's'} ${u.streak >= 10 ? '(¡máxima!)' : '(cada día seguido suma +' + fmt(50) + ')'}`,
          `💵 En mano: ${fmt(u.money)}`
        ])
      )
    }

    case 'perfil':
    case 'profile':
    case 'yo': {
      const target = mentioned[0] || quotedSender || sender
      const t = getUser(jid, target)
      const w = t.weapon ? WEAPON_BY_ID.get(t.weapon) : null
      const h = t.house ? HOUSE_BY_ID.get(t.house) : null
      const wanted = getWanted(t)
      return reply(
        box(`👤 PERFIL`, [
          `🙋 ${tag(target)}`,
          `💵 Mano: ${fmt(t.money)} · 🏦 Banco: ${fmt(t.bank)}`,
          `💎 Total: ${fmt(t.money + t.bank)}`,
          `🔫 Arma: ${w ? `${w.emoji} ${w.name}` : 'ninguna'} (${t.weapons.length} en total)`,
          `🚗 Vehículos: ${t.vehicles.length}`,
          `🏠 Casa: ${h ? `${h.emoji} ${h.name}` : t.houseOf ? 'compartida' : 'sin casa'}`,
          `🔥 Racha diaria: ${t.streak || 0}`,
          `🚨 Buscado: ${wanted > 0 ? '⭐'.repeat(Math.min(wanted, 5)) : 'no'}`,
          `📍 Ubicación: ${t.loc === 'casa' ? '🏠 casa' : t.jail ? '⛓️ preso' : `robo #${t.loc}`}`
        ]),
        { mentions: [target] }
      )
    }

    case 'ruleta':
    case 'roulette': {
      const u = getUser(jid, sender)
      const raw = (args[0] || '').toLowerCase()
      const alias = { rojo: 'rojo', red: 'rojo', negro: 'negro', black: 'negro', verde: 'verde', par: 'par', impar: 'impar' }
      let kind = alias[raw]
      let numPick = null
      if (!kind && /^\d{1,2}$/.test(raw) && Number(raw) >= 0 && Number(raw) <= 36) {
        kind = 'numero'
        numPick = Number(raw)
      }
      if (!kind) return reply('🎡 Uso: */ruleta <rojo|negro|verde|par|impar|0-36> <cantidad|all>*\n_Paga x2 color/par/impar · x15 verde · x36 número exacto_')
      const bet = parseAmount(args[1], u.money)
      if (!bet || bet < CONFIG.minBet) return reply(`🎡 Apuesta mínima: ${fmt(CONFIG.minBet)}`)
      if (bet > u.money) return reply(`💸 Saldo: ${fmt(u.money)}`)
      const RED = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36])
      const n = rand(0, 36)
      const color = n === 0 ? 'verde' : RED.has(n) ? 'rojo' : 'negro'
      let mult = 0
      if (kind === 'numero' && n === numPick) mult = 35
      else if (kind === 'verde' && n === 0) mult = 14
      else if ((kind === 'rojo' || kind === 'negro') && color === kind) mult = 1
      else if (kind === 'par' && n !== 0 && n % 2 === 0) mult = 1
      else if (kind === 'impar' && n % 2 === 1) mult = 1
      u.money += mult > 0 ? bet * mult : -bet
      saveDB()
      const ic = { rojo: '🔴', negro: '⚫', verde: '🟢' }[color]
      return reply(
        box('🎡 RULETA', [
          `Apostaste: *${kind === 'numero' ? numPick : kind}* · ${fmt(bet)}`,
          `La bola cayó en: ${ic} *${n}*`,
          mult > 0 ? `🎉 ¡Ganaste ${fmt(bet * mult)}!` : `💀 Perdiste ${fmt(bet)}`,
          `🏦 Saldo: ${fmt(u.money)}`
        ])
      )
    }

    case 'ppt':
    case 'piedrapapeltijera': {
      const opts = { piedra: '🪨', papel: '📄', tijera: '✂️' }
      const mine = normTxt(args[0] || '')
      if (!opts[mine]) return reply('✂️ Uso: */ppt <piedra|papel|tijera> [apuesta]* · Ej: */ppt papel 50*')
      const u = getUser(jid, sender)
      let bet = 0
      if (args[1]) {
        bet = parseAmount(args[1], u.money)
        if (!bet || bet < CONFIG.minBet) return reply(`✂️ Apuesta mínima: ${fmt(CONFIG.minBet)}`)
        if (bet > u.money) return reply(`💸 Saldo: ${fmt(u.money)}`)
      }
      const bot = pick(Object.keys(opts))
      const win = (mine === 'piedra' && bot === 'tijera') || (mine === 'papel' && bot === 'piedra') || (mine === 'tijera' && bot === 'papel')
      const res = mine === bot ? 0 : win ? 1 : -1
      if (bet) {
        u.money += res * bet
        saveDB()
      }
      return reply(
        box('✂️ PIEDRA, PAPEL O TIJERA', [
          `Vos: ${opts[mine]} · Yo: ${opts[bot]}`,
          res === 0 ? '🤝 ¡Empate!' : res > 0 ? '🎉 ¡Ganaste!' : '😈 ¡Gané yo!',
          ...(bet ? [res === 0 ? 'Apuesta devuelta' : res > 0 ? `+${fmt(bet)}` : `-${fmt(bet)}`, `🏦 Saldo: ${fmt(u.money)}`] : [])
        ])
      )
    }

    case '8ball':
    case 'bola8':
    case 'bolamagica': {
      const q = args.join(' ').trim()
      if (!q) return reply('🎱 Uso: */8ball <pregunta>* · Ej: */8ball ¿voy a ser millonario?*')
      const ans = [
        'Sí, sin dudas', 'Todo apunta a que sí', 'Es muy probable', 'Podés contar con eso', 'Sí, definitivamente',
        'Todavía no está claro, probá de nuevo', 'Mejor no te lo digo ahora', 'Concentrate y preguntá otra vez', 'No lo sé, tirá otra vez',
        'No cuentes con eso', 'Mi respuesta es no', 'Mis fuentes dicen que no', 'Muy dudoso', 'Ni en pedo', 'Ni lo sueñes'
      ]
      return reply(box('🎱 BOLA MÁGICA', [`❓ ${cut(q, 120)}`, `🔮 *${pick(ans)}*`]))
    }

    case 'dado':
    case 'dice': {
      const sides = clamp(parseInt(args[0], 10) || 6, 2, 1000)
      return reply(box('🎲 DADO', [`d${sides} ➜ *${rand(1, sides)}*`]))
    }

    case 'elegir':
    case 'choose': {
      const opts = args
        .join(' ')
        .split(/\s*\|\s*|\s*,\s*|\s+o\s+/i)
        .map((x) => x.trim())
        .filter(Boolean)
      if (opts.length < 2) return reply('🤔 Uso: */elegir <opción 1> | <opción 2> | ...* · Ej: */elegir pizza | empanadas | milanesa*')
      return reply(box('🤔 ELIJO...', [`🎯 *${pick(opts)}*`, `_(entre ${opts.length} opciones)_`]))
    }

    case 'calc':
    case 'calcular':
    case 'calculadora': {
      const expr = args.join(' ').replace(/,/g, '.').replace(/[x×]/gi, '*').replace(/÷/g, '/').replace(/\^/g, '**')
      if (!expr.trim()) return reply('🧮 Uso: */calc <cuenta>* · Ej: */calc (5+3)*2* · */calc 2^10*')
      if (expr.length > 100 || !/^[\d+\-*/().%\s]+$/.test(expr)) return reply('❌ Solo números y + - * / ^ % ( )')
      try {
        const val = Function(`"use strict"; return (${expr})`)()
        if (typeof val !== 'number' || !Number.isFinite(val)) return reply('❌ Esa cuenta no tiene resultado (¿dividiste por 0?).')
        return reply(box('🧮 CALCULADORA', [`${cut(args.join(' '), 60)}`, `➜ *${num2(val)}*`]))
      } catch {
        return reply('❌ No entendí la cuenta.')
      }
    }

    case 'hora':
    case 'time': {
      const city = args.join(' ').trim()
      let tz = 'America/Argentina/Buenos_Aires'
      let where = 'Argentina (Buenos Aires)'
      try {
        if (city) {
          if (apiLimited(sender)) return reply('⏳ Esperá unos segundos entre consultas.')
          const geo = await fetchJson(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1&language=es`)
          const pl = geo?.results?.[0]
          if (!pl?.timezone) return reply('❌ No encontré esa ciudad.')
          tz = pl.timezone
          where = [pl.name, pl.admin1, pl.country].filter(Boolean).join(', ')
        }
        const now = new Date()
        const hora = now.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: tz })
        const fecha = now.toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: tz })
        return reply(box('🕒 HORA', [`📍 ${where}`, `⏰ *${hora}*`, `📅 ${fecha}`, `🌐 ${tz}`]))
      } catch {
        return reply('⚠️ No pude consultar la hora ahora. Probá de nuevo.')
      }
    }

    case 'estado':
    case 'status':
    case 'info': {
      const mem = process.memoryUsage().rss / 1024 / 1024
      return reply(
        box('📊 ESTADO DEL BOT', [
          `🟢 Activo hace: ${fmtDur(process.uptime() * 1000)}`,
          `🤖 Bots online: ${openSockets.size}/${MAX_SESSIONS}`,
          `🧠 Memoria: ${num2(mem)} MB`,
          `💻 Node ${process.version}`,
          ...(isGroup ? [`👥 Jugadores con cuenta acá: ${Object.keys(getGroupUsers(jid)).length}`] : [])
        ])
      )
    }

    case 'abrazar':
    case 'hug':
    case 'besar':
    case 'kiss':
    case 'golpear':
    case 'punch':
    case 'acariciar':
    case 'pat': {
      const act = { hug: 'abrazar', kiss: 'besar', punch: 'golpear', pat: 'acariciar' }[cmd] || cmd
      const ACT = {
        abrazar: { e: '🤗', t: ['le dio un abrazo gigante a', 'abrazó fuerte a', 'envolvió en un abrazo a'] },
        besar: { e: '😘', t: ['le dio un beso a', 'besó en la mejilla a', 'le mandó un beso a'] },
        golpear: { e: '👊', t: ['le pegó un golpe a', 'le dio un coscorrón a', 'le tiró una chancleta a'] },
        acariciar: { e: '🥰', t: ['acarició la cabeza de', 'le hizo mimos a', 'le dio cariñitos a'] }
      }[act]
      const target = mentioned[0] || quotedSender
      if (!target) return reply(`${ACT.e} Uso: */${act} @persona* (o respondé a su mensaje)`)
      if (target === sender) return reply(`${ACT.e} ${tag(sender)} se ${act === 'golpear' ? 'pegó solo, qué dolor' : 'dio amor propio'}.`, { mentions: [sender] })
      return reply(`${ACT.e} ${tag(sender)} ${pick(ACT.t)} ${tag(target)}`, { mentions: [sender, target] })
    }

    case 'sortear':
    case 'sorteo':
    case 'raffle': {
      if (!isGroup) return reply('👥 Solo en grupos.')
      const gm = (await getGroupMeta(sock, jid)) || meta
      const members = [...new Set((gm?.participants || []).map(participantJid).filter((id) => id && !matchBotNumber(jidKey(id))))]
      if (members.length < 2) return reply('⚠️ No pude leer los miembros del grupo. Probá de nuevo.')
      const winner = pick(members)
      const prize = args.join(' ').trim()
      return reply(
        box('🎉 SORTEO', [...(prize ? [`🎁 Premio: *${cut(prize, 80)}*`] : []), `👑 Ganador/a: ${tag(winner)}`, `🎲 Entre ${members.length} participantes`]),
        { mentions: [winner] }
      )
    }

    case 'todos':
    case 'tagall':
    case 'invocar': {
      if (!isGroup) return reply('👥 Solo en grupos.')
      const gm = (await getGroupMeta(sock, jid)) || meta
      const me = (gm?.participants || []).find((p) => {
        const c = participantJid(p)
        return c && (c === sender || samePhone(jidKey(c), senderNum))
      })
      if (!isOwner && !me?.admin) return reply('🚫 Solo los admins del grupo (o el dueño) pueden mencionar a todos.')
      const members = [...new Set((gm?.participants || []).map(participantJid).filter((id) => id && !matchBotNumber(jidKey(id))))]
      const msg = args.join(' ').trim() || 'Atención a todos'
      return reply(`📣 *${cut(msg, 200)}*\n\n${members.map((id) => `• ${tag(id)}`).join('\n')}`, { mentions: members })
    }

    case 'grupoinfo':
    case 'infogrupo':
    case 'groupinfo': {
      if (!isGroup) return reply('👥 Solo en grupos.')
      const gm = await getGroupMeta(sock, jid, true)
      if (!gm) return reply('⚠️ No pude leer los datos del grupo. Probá de nuevo.')
      const admins = (gm.participants || []).filter((x) => x.admin).length
      const created = gm.creation ? new Date(gm.creation * 1000).toLocaleDateString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires' }) : '?'
      return reply(
        box('👥 INFO DEL GRUPO', [
          `📛 ${gm.subject || '?'}`,
          `👤 Miembros: ${(gm.participants || []).length} · 🛡️ Admins: ${admins}`,
          `📅 Creado: ${created}`,
          `🔒 Solo admins escriben: ${gm.announce ? 'sí' : 'no'}`,
          ...(gm.desc ? ['', `📝 ${cut(String(gm.desc).replace(/\s+/g, ' '), 200)}`] : [])
        ])
      )
    }

    case 'trivia': {
      const sk = scopeKey(jid)
      if (triviaGames.has(sk)) return reply('❓ Ya hay una trivia en curso: respondé con */responder <a|b|c|d>*')
      if (apiLimited(`trivia|${sk}`, 6000)) return reply('⏳ Esperá unos segundos para otra trivia.')
      try {
        const d = await fetchJson('https://opentdb.com/api.php?amount=1&type=multiple&encode=url3986', { timeout: 10000 })
        const q = d?.results?.[0]
        if (!q) return reply('⚠️ No pude traer una pregunta ahora. Probá de nuevo.')
        const dec = (x) => decodeURIComponent(x)
        const correct = dec(q.correct_answer)
        const opts = [correct, ...q.incorrect_answers.map(dec)]
        for (let i = opts.length - 1; i > 0; i--) {
          const j = rand(0, i)
          ;[opts[i], opts[j]] = [opts[j], opts[i]]
        }
        const correctIdx = opts.indexOf(correct)
        const [qt, ...ot] = await Promise.all([translateTextQuick(dec(q.question), 'es'), ...opts.map((o) => translateTextQuick(o, 'es'))])
        const reward = { easy: 100, medium: 200, hard: 350 }[q.difficulty] || 150
        const L = ['A', 'B', 'C', 'D']
        const game = { correctIdx, correctText: ot[correctIdx], reward, answered: new Set(), timer: null }
        game.timer = setTimeout(() => {
          triviaGames.delete(sk)
          sock.sendMessage(jid, { text: `⏰ Se acabó el tiempo. La respuesta era *${L[correctIdx]}) ${game.correctText}*` }).catch(() => {})
        }, 30000)
        triviaGames.set(sk, game)
        return reply(
          box('❓ TRIVIA', [
            `🏷️ ${decodeURIComponent(q.category)} · ${({ easy: 'fácil', medium: 'media', hard: 'difícil' })[q.difficulty] || ''}`,
            '',
            `*${cut(qt, 300)}*`,
            '',
            ...ot.map((o, i) => `${L[i]}) ${cut(o, 80)}`),
            '',
            `💰 Premio: ${fmt(reward)} · ⏱️ 30 s`,
            '👉 Respondé con */responder a* (o */a*, */b*, */c*, */d*)'
          ])
        )
      } catch {
        return reply('⚠️ No pude iniciar la trivia ahora. Probá de nuevo en un rato.')
      }
    }

    case 'responder':
    case 'resp':
    case 'a':
    case 'b':
    case 'c':
    case 'd': {
      const sk = scopeKey(jid)
      const g = triviaGames.get(sk)
      const letter = ['a', 'b', 'c', 'd'].includes(cmd) ? cmd : (args[0] || '').toLowerCase()
      if (!g) return ['a', 'b', 'c', 'd'].includes(cmd) ? undefined : reply('❓ No hay ninguna trivia en curso. Iniciá una con */trivia*')
      const idx = ['a', 'b', 'c', 'd'].indexOf(letter)
      if (idx < 0) return reply('👉 Respondé con */responder <a|b|c|d>*')
      if (g.answered.has(sender)) return reply(`${tag(sender)} ya respondiste, esperá a los demás 😉`, { mentions: [sender] })
      g.answered.add(sender)
      if (idx === g.correctIdx) {
        clearTimeout(g.timer)
        triviaGames.delete(sk)
        const u = getUser(jid, sender)
        u.money += g.reward
        saveDB()
        return reply(box('🎉 ¡CORRECTO!', [`${tag(sender)} acertó: *${'ABCD'[g.correctIdx]}) ${g.correctText}*`, `💰 +${fmt(g.reward)}`]), { mentions: [sender] })
      }
      return reply(`❌ ${tag(sender)} no es esa. ¡Los demás pueden seguir intentando!`, { mentions: [sender] })
    }

    case 'dormir':
    case 'sleep':
    case 'descansar': {
      const u = getUser(jid, sender)
      if (policeFights.has(scopedKey(jid, sender))) return reply('🚓 Respondé: */disparar* · */huir* · */rendirse*')
      const hd = updateHome(jid, u)
      if (!hd) {
        saveDB()
        return reply(noHouseBox())
      }
      const today = new Date().toDateString()
      if (u.sleepDay !== today) {
        u.sleepDay = today
        u.sleepUses = 0
      }
      if (u.sleepUses >= CONFIG.sleepPerDay) {
        saveDB()
        return reply(
          box('😴 SIN SUEÑO', [
            `Ya dormiste ${CONFIG.sleepPerDay}/${CONFIG.sleepPerDay} veces hoy`,
            '⏰ Se renuevan mañana (a las 00:00)',
            `🔋 Energía: ${Math.floor(u.energy)}/${hd.maxEnergy}`
          ])
        )
      }
      u.sleepUses++
      u.energy = hd.maxEnergy
      u.energyAt = Date.now()
      saveDB()
      return reply(
        box('😴 DORMISTE', [
          `🔋 Energía: ${hd.maxEnergy}/${hd.maxEnergy} (completa)`,
          `🛏️ Usos hoy: ${u.sleepUses}/${CONFIG.sleepPerDay}`
        ])
      )
    }

    case 'casas':
    case 'inmobiliaria': {
      const lines = []
      for (const h of HOUSES) {
        lines.push(`#${h.id} ${h.emoji} ${h.name} · ${fmt(h.price)}`)
        lines.push(`   🔋 máx ${h.maxEnergy} · +${h.regen}/h · 👥 entran ${h.cap} · 🧾 ${fmt(billTotal(h))} cada ${fmtDur(CONFIG.billPeriod)}`)
      }
      lines.push(
        '',
        '👉 */comprar casa <#> [banco]*',
        '🔁 Mudarte a una mejor te devuelve el 50% de la anterior',
        '🔋 Cada robo gasta energía según su dificultad',
        '💡💧 Sin luz o agua no recargás · 🔥🏛️ sin gas o municipal, la mitad'
      )
      return reply(box('🏘️ INMOBILIARIA', lines))
    }

    case 'casa':
    case 'micasa':
    case 'hogar':
    case 'energia':
    case 'energía':
    case 'impuestos':
    case 'servicios':
    case 'facturas': {
      const u = getUser(jid, sender)
      const keys = args.map((a) => SVC_ALIASES[a.toLowerCase()]).filter(Boolean)
      const all = args.some((a) => /^(todo|todos|todas|all)$/i.test(a))
      const pay = args.some((a) => /^(pagar|pay)$/i.test(a)) || keys.length > 0 || all
      if (pay) {
        if (!houseHost(jid, u)) return reply(noHouseBox())
        const sel = all || !keys.length ? SVC_KEYS : [...new Set(keys)]
        const forId = mentioned[0] && mentioned[0] !== sender ? mentioned[0] : undefined
        const res = payBills(jid, u, sel, hasBankFlag(args), forId)
        if (res.err) return reply(res.err)
        saveDB()
        return reply(
          box('🧾 SERVICIOS PAGADOS', [
            ...(forId ? [`👤 Pagaste la parte de ${tag(res.target)}`] : []),
            ...res.items.map(([k, amt]) => `${SERVICES[k].emoji} ${SERVICES[k].name}: ${fmt(amt)}`),
            `💸 Total: ${fmt(res.total)}`,
            hasBankFlag(args) ? `🏦 Banco: ${fmt(u.bank)}` : `💵 Mano: ${fmt(u.money)}`
          ]),
          { mentions: forId ? [forId] : [] }
        )
      }
      const lines = homeLines(jid, u)
      saveDB()
      const hostU = houseHost(jid, u)
      return reply(box('🏠 MI CASA', lines), { mentions: hostU ? residentsOf(jid, hostU) : [] })
    }

    case 'compartir':
    case 'roomie':
    case 'invitarcasa': {
      const u = getUser(jid, sender)
      if (!u.house)
        return reply(u.houseOf ? '🏠 Solo el dueño de la casa puede invitar gente.' : noHouseBox())
      const t = mentioned[0] || quotedSender
      if (!t || t === sender) return reply('🤝 Uso: */compartir @persona* · compartís tu casa y se dividen las facturas')
      const hd = updateHome(jid, u)
      const res = residentsOf(jid, u)
      if (res.includes(t)) return reply(`🏠 ${tag(t)} ya vive con vos.`, { mentions: [t] })
      const tu = getUser(jid, t)
      if (tu.house || tu.houseOf)
        return reply(`🏠 ${tag(t)} ya tiene casa${tu.houseOf ? ' (vive en la de otro: */salircasa*)' : ' propia'}.`, { mentions: [t] })
      if (res.length >= hd.cap)
        return reply(`🏠 Tu casa está llena: entran ${hd.cap} personas en ${hd.name}. Mudate a una más grande (*/casas*).`)
      houseInvites.set(scopedKey(jid, t), { host: sender, expires: Date.now() + CONFIG.houseInviteWindow })
      const n = res.length + 1
      return reply(
        box('🤝 CASA COMPARTIDA', [
          `${tag(sender)} invita a ${tag(t)} a vivir en ${hd.emoji} ${hd.name}`,
          `🧾 Facturas entre ${n}: ~${fmt(Math.ceil(billTotal(hd) / n))} cada uno cada ${fmtDur(CONFIG.billPeriod)}`,
          '⚠️ Si alguien no paga su parte, se corta el servicio para todos',
          `👉 ${tag(t)}: */aceptarcasa* (${fmtDur(CONFIG.houseInviteWindow)})`
        ]),
        { mentions: [sender, t] }
      )
    }

    case 'aceptarcasa':
    case 'mudarme':
    case 'unirmecasa': {
      const u = getUser(jid, sender)
      const sk = scopeKey(jid)
      const hInvKey = `${sk}|${sender}`
      const foundH = houseInvites.has(hInvKey)
        ? [hInvKey, houseInvites.get(hInvKey)]
        : [...houseInvites.entries()].find(([k]) => k.startsWith(`${sk}|`) && jidKey(k.split('|')[1]) === senderNum)
      const inv = foundH?.[1]
      if (!inv || Date.now() > inv.expires) {
        if (foundH) houseInvites.delete(foundH[0])
        return reply('🏠 No tenés invitaciones de casa pendientes en este grupo.')
      }
      if (u.house || u.houseOf) return reply('🏠 Ya tenés casa.')
      const host = getUser(jid, inv.host)
      if (!host.house) return reply('🏠 Esa casa ya no existe.')
      advanceHouse(jid, host)
      if (residentsOf(jid, host).length >= HOUSE_BY_ID.get(host.house.id).cap) return reply('🏠 La casa ya está llena.')
      const hostId = resolveUserJid(inv.host)
      if (!host.house.members.includes(sender)) host.house.members.push(sender)
      u.houseOf = hostId
      u.energy = 0
      u.energyAt = Date.now()
      for (const [k, v] of houseInvites) if (v === inv) houseInvites.delete(k)
      saveDB()
      const hd = HOUSE_BY_ID.get(host.house.id)
      const n = residentsOf(jid, host).length
      return reply(
        box('🏠 TE MUDASTE', [
          `${hd.emoji} ${hd.name} de ${tag(hostId)}`,
          `👥 Conviven: ${residentsOf(jid, host).map(tag).join(', ')}`,
          `🧾 Cada uno paga ~${fmt(Math.ceil(billTotal(hd) / n))} por factura (*/impuestos*)`,
          `🔋 Tu energía arranca en 0 y se recarga acá (+${hd.regen}/h)`
        ]),
        { mentions: residentsOf(jid, host) }
      )
    }

    case 'salircasa':
    case 'dejarcasa': {
      const u = getUser(jid, sender)
      if (!u.houseOf) return reply(u.house ? '🏠 Sos el dueño. Podés echar gente con */echar @persona*.' : '🏠 No vivís en la casa de nadie.')
      updateHome(jid, u)
      const host = houseHost(jid, u)
      if (host && shareOf(host.house, jidOf(jid, u)) > 0)
        return reply('🧾 Pagá tu parte de las facturas antes de irte: */impuestos pagar todo*')
      if (host) host.house.members = host.house.members.filter((x) => x !== sender)
      u.houseOf = null
      u.energy = 0
      u.energyAt = Date.now()
      saveDB()
      return reply('🚪 Te fuiste de la casa compartida. Sin casa no hay energía: */casas*')
    }

    case 'echar':
    case 'expulsar': {
      const u = getUser(jid, sender)
      if (!u.house) return reply('🏠 Solo el dueño de la casa puede echar gente.')
      const t = mentioned[0] || quotedSender
      if (!t || t === sender) return reply('🚪 Uso: */echar @persona*')
      updateHome(jid, u)
      if (!u.house.members.includes(t)) return reply(`🏠 ${tag(t)} no vive en tu casa.`, { mentions: [t] })
      const tu = getUser(jid, t)
      updateHome(jid, tu)
      const owner = u.house.owner
      const debt = u.house.shares[t]
      let moved = 0
      if (debt)
        for (const k of SVC_KEYS) {
          const v = debt[k] || 0
          if (!v) continue
          u.house.shares[owner] ??= {}
          u.house.shares[owner][k] = (u.house.shares[owner][k] || 0) + v
          moved += v
        }
      delete u.house.shares[t]
      u.house.members = u.house.members.filter((x) => x !== t)
      tu.houseOf = null
      tu.energy = 0
      tu.energyAt = Date.now()
      saveDB()
      return reply(
        box('🚪 ECHADO', [`${tag(t)} ya no vive en tu casa`, ...(moved ? [`🧾 Te quedás con su deuda: ${fmt(moved)}`] : [])]),
        { mentions: [t] }
      )
    }

    case 'carcel':
    case 'cárcel':
    case 'jail': {
      const who = mentioned[0] || quotedSender || sender
      const ju = getUser(jid, who)
      if (!isJailed(ju)) return reply(`🔓 ${tag(who)} no está preso.`, { mentions: [who] })
      return reply(
        box('⛓️ CÁRCEL', [
          `👤 ${tag(who)}`,
          `⏱️ Le quedan ${fmtDur(ju.jail.until - Date.now())}`,
          `💰 Fianza ahora: ${fmt(bailNow(ju))}`,
          `👉 */fianza${who === sender ? '' : ' @persona'}* [banco] · o esperar`,
          '_La fianza baja a medida que pasa el tiempo_'
        ]),
        { mentions: [who] }
      )
    }

    case 'escapar':
    case 'fugarse':
    case 'evadir': {
      const sk = scopeKey(jid)
      const u = getUser(jid, sender)
      if (policeFights.has(`${sk}|${sender}`)) return reply('🚓 Respondé: */disparar* · */huir* · */rendirse*')
      if (!isJailed(u)) {
        return reply(u.cuffed ? '⛓️ Ya te escapaste: pedile a un amigo que te desate con */desatar @vos*' : '🔓 No estás preso.')
      }
      if (u.jail.noEscape || u.jail.escapeTried) {
        return reply(
          box('🔒 MÁXIMA SEGURIDAD', [
            'Ya agotaste tu único intento de fuga o estás marcado por fuga anterior.',
            '🚫 No podés volver a usar */escapar* en esta condena.',
            `⏱️ Te quedan ${fmtDur(u.jail.until - Date.now())} · 💰 Fianza: ${fmt(bailNow(u))} (*/fianza*)`
          ])
        )
      }
      u.jail.escapeTried = true
      const helper = Object.entries(getGroupUsers(jid)).find(
        ([, x]) => x !== u && x.loc === 'carcel' && Date.now() >= (x.arriveAt || 0) && (x.picks || 0) > 0 && !isJailed(x) && !x.cuffed
      )
      const helperId = helper ? resolveUserJid(helper[0]) : null
      const chance = helperId ? CONFIG.escapeChanceHelped : CONFIG.escapeChance
      if (rand(1, 100) <= chance) {
        u.jail = null
        u.cuffed = true
        u.escapedBefore = true
        const st = addWanted(u, 2)
        goHome(u)
        saveDB()
        return reply(
          box('🏃 ¡TE ESCAPASTE!', [
            `🎯 ${chance}% de chance`,
            '⛓️ Saliste con las esposas puestas: no podés robar, trabajar ni viajar',
            `🚨 Fuga registrada (${'⭐'.repeat(st)}): si te vuelven a agarrar vas a máxima seguridad sin /escapar`,
            `🗝️ Un amigo con ganzúas tiene que usar */desatar ${tag(sender)}*${helperId ? ` (${tag(helperId)} te estaba esperando)` : ''}`,
            `🛒 Las ganzúas se compran en la armería: ${fmt(CONFIG.lockpickPrice)} c/u`
          ]),
          { mentions: helperId ? [sender, helperId] : [sender] }
        )
      }
      const extra = CONFIG.escapeFailMinutes * 60 * 1000
      u.jail.until += extra
      u.jail.total += extra
      u.jail.bail = Math.round((u.jail.bail || 100) * 1.5)
      u.jail.noEscape = true
      saveDB()
      return reply(
        box('🚨 TE AGARRARON ESCAPANDO', [
          `🎯 Tenías ${chance}% de chance`,
          `⏱️ +${fmtDur(extra)} de condena extra (quedan ${fmtDur(u.jail.until - Date.now())})`,
          '🔒 Te pasaron a máxima seguridad: ya no podés volver a usar */escapar* en esta condena',
          `💰 Fianza ahora: ${fmt(bailNow(u))}`
        ])
      )
    }

    case 'desatar':
    case 'liberar':
    case 'unlock': {
      const u = getUser(jid, sender)
      const who = mentioned[0] || quotedSender
      if (!who) return reply('🗝️ Uso: */desatar @persona* · cuesta 1 ganzúa (se compra en */armeria*)')
      if (who === sender) return reply('⛓️ No podés desatarte vos mismo: tenés las manos esposadas. Pedile ayuda a un amigo.')
      if (u.cuffed) return reply('⛓️ Vos también estás esposado: pedile a alguien que te desate.')
      if (isJailed(u)) return reply('⛓️ Estás preso: no podés desatar a nadie.')
      const t = getUser(jid, who)
      if (!t.cuffed) {
        return reply(isJailed(t) ? `⛓️ ${tag(who)} sigue preso: primero tiene que usar */escapar*.` : `🔓 ${tag(who)} no tiene esposas.`, {
          mentions: [who]
        })
      }
      if ((u.picks || 0) < 1)
        return reply(`🗝️ No tenés ganzúas. Comprá en la armería: */comprar ganzua* (${fmt(CONFIG.lockpickPrice)} c/u)`)
      u.picks -= 1
      t.cuffed = false
      saveDB()
      return reply(
        box('🔓 DESATADO', [
          `📤 ${tag(sender)} desató a ${tag(who)}`,
          `🗝️ Ganzúas que te quedan: ${u.picks}`,
          `✅ ${tag(who)} ya está libre`
        ]),
        { mentions: [sender, who] }
      )
    }

    case 'fianza':
    case 'bail': {
      const who = mentioned[0] || quotedSender || sender
      const ju = getUser(jid, who)
      if (!isJailed(ju)) return reply(`🔓 ${tag(who)} no está preso.`, { mentions: [who] })
      const price = bailNow(ju)
      const useBank = hasBankFlag(args)
      const payer = getUser(jid, sender)
      if (!payWith(payer, price, useBank)) return reply(noFundsMsg(payer, price, useBank), { mentions: [who] })
      ju.jail = null
      saveDB()
      return reply(
        box('🔓 FIANZA PAGADA', [
          who === sender ? `👤 ${tag(who)} salió libre` : `📤 ${tag(sender)} pagó la fianza de ${tag(who)}`,
          `💸 -${fmt(price)}`,
          useBank ? `🏦 Banco: ${fmt(payer.bank)}` : `💵 Mano: ${fmt(payer.money)}`
        ]),
        { mentions: [sender, who] }
      )
    }

    case 'confiscados':
    case 'corralon':
    case 'corralón':
    case 'impound': {
      const u = getUser(jid, sender)
      const items = impoundItems(u)
      if (!items.length) return reply('🚓 No tenés nada confiscado.')
      const lines = items.map((it, i) => {
        const { obj, fee } = impoundInfo(it)
        return `#${i + 1} ${obj.emoji} ${obj.name} ${it.t === 'w' ? '(arma)' : '(vehículo)'} · 💸 ${fmt(fee)}`
      })
      lines.push('', '👉 */recuperar <#> [banco]*')
      return reply(box('🚓 CORRALÓN', lines))
    }

    case 'recuperar':
    case 'recoger': {
      const u = getUser(jid, sender)
      const items = impoundItems(u)
      const n = parseNum(args.find((a) => /^\d+$/.test(a)))
      if (!items.length) return reply('🚓 No tenés nada confiscado.')
      const it = items[n - 1]
      if (!(n > 0) || !it) return reply('🚓 Uso: */recuperar <#> [banco]* · mirá los números con */confiscados*')
      const { obj, fee } = impoundInfo(it)
      const useBank = hasBankFlag(args)
      const dup = it.t === 'w' && u.weapons.includes(obj.id)
      if (!dup && !payWith(u, fee, useBank)) return reply(noFundsMsg(u, fee, useBank))
      if (it.t === 'v') {
        u.impounded.splice(n - 1, 1)
        u.vehicles.push(obj.id)
      } else {
        u.impoundedWeapons.splice(n - 1 - u.impounded.length, 1)
        if (!dup) {
          u.weapons.push(obj.id)
          const cur = WEAPON_BY_ID.get(u.weapon)
          if (!cur || obj.power > cur.power) u.weapon = obj.id
        }
      }
      saveDB()
      return reply(
        box(it.t === 'w' ? '🔫 ARMA RECUPERADA' : '🚗 VEHÍCULO RECUPERADO', [
          `${obj.emoji} ${obj.name}`,
          dup ? '🎁 Ya tenías una igual: te la liberamos sin cobrar' : `💸 -${fmt(fee)}`,
          useBank ? `🏦 Banco: ${fmt(u.bank)}` : `💵 Mano: ${fmt(u.money)}`
        ])
      )
    }

    case 'ping': {
      const ts = Number(m.messageTimestamp?.toString?.() ?? m.messageTimestamp)
      const inMs = ts ? Date.now() - ts * 1000 : null
      const t0 = Date.now()
      const sent = await sock.sendMessage(jid, { text: '🏓 Midiendo...' }, { quoted: m })
      const outMs = Date.now() - t0
      return sock.sendMessage(jid, {
        text: box('🏓 PING', [
          inMs !== null ? `📥 Llegada: ${inMs} ms` : '📥 Sin dato',
          `📤 Envío: ${outMs} ms`,
          `🤖 Sesión: +${sessionNumber} (${openSockets.size}/${MAX_SESSIONS} bots online)`
        ]),
        edit: sent.key
      })
    }

    case 'reiniciar':
    case 'restart': {
      if (!isOwner) return reply('🚫 Solo dueño.')
      const ts = Number(m.messageTimestamp?.toString?.() ?? m.messageTimestamp)
      if (ts && ts * 1000 < BOOT_TIME - 5000) return
      saveDB()
      await reply('🔄 *Reiniciando...*')
      setTimeout(() => {
        for (const s of activeSockets.values()) {
          try { s.end(undefined) } catch {}
        }
        if (!process.env.pm_id && !process.env.NODEMON) {
          spawn(process.argv[0], process.argv.slice(1), {
            detached: true,
            stdio: 'ignore',
            cwd: process.cwd(),
            env: process.env
          }).unref()
        }
        process.exit(0)
      }, 1500)
      return
    }

    case 'botgrupo':
    case 'botgroup':
    case 'estadobots':
    case 'botsgrupo':
    case 'apagar':
    case 'apagarbot':
    case 'off':
    case 'encender':
    case 'on':
    case 'prender': {
      if (!isOwner) return reply('🚫 Solo dueño.')
      if (!isGroup) return reply('👥 Solo en grupos.')
      db.offGroups ??= {}
      db.disabledBotsByGroup ??= {}

      if (!originSession.has(m.key.id)) await sleep(300)
      const callerSession = originSession.get(m.key.id)
      const onlineKeys = [...openSockets.keys()]
      const responder =
        (callerSession && openSockets.has(callerSession) && isBotInGroup(meta, callerSession, openSockets.get(callerSession))) ? callerSession :
        (onlineKeys.find((k) => isBotInGroup(meta, k, openSockets.get(k))) || onlineKeys[0] || sessionNumber)
      if (!samePhone(responder, sessionNumber)) return

      const lowerArgs = args.map((a) => a.toLowerCase())
      let action = null
      if (['apagar', 'apagarbot', 'off'].includes(cmd)) action = 'off'
      else if (['encender', 'on', 'prender'].includes(cmd)) action = 'on'
      else if (lowerArgs.some((a) => ['off', 'apagar', 'desactivar', 'mute', 'silenciar'].includes(a))) action = 'off'
      else if (lowerArgs.some((a) => ['on', 'encender', 'activar', 'prender'].includes(a))) action = 'on'

      let targetBot = ''
      for (const a of args) {
        if (a.startsWith('@')) continue
        const d = a.replace(/\D/g, '')
        if (!d) continue
        if (d.length <= 2) {
          const idx = parseInt(d, 10) - 1
          const allBots = [...activeNumbers]
          if (idx >= 0 && idx < allBots.length) {
            targetBot = allBots[idx]
            break
          }
        }
        const matched = matchBotNumber(d)
        if (matched) {
          targetBot = matched
          break
        }
      }
      if (!targetBot && mentioned[0]) {
        targetBot = matchBotNumber(jidKey(mentioned[0]))
        if (!targetBot) {
          for (const [botNum, bSock] of openSockets.entries()) {
            if (normJid(bSock?.user?.lid) === mentioned[0] || normJid(bSock?.user?.id) === mentioned[0]) {
              targetBot = botNum
              break
            }
          }
        }
      }
      if (!targetBot && ctx.stanzaId && sentBySession.has(ctx.stanzaId)) {
        targetBot = matchBotNumber(sentBySession.get(ctx.stanzaId))
      }
      if (!targetBot && quotedSender) {
        targetBot = matchBotNumber(jidKey(quotedSender))
      }

      if (!action) {
        const all = [...activeNumbers]
        const lines = all.map((num, i) => {
          const bSock = openSockets.get(num)
          const online = bSock ? (isBotInGroup(meta, num, bSock) ? '🟢 en grupo' : '⚪ fuera del grupo') : '🟡 offline'
          const disabled = isBotDisabledInGroup(jid, num)
          return `#${i + 1} +${num} · ${online} · ${disabled ? '🔴 DESACTIVADO' : '✅ ACTIVO'}`
        })
        lines.push(
          '',
          `🌐 Estado general del grupo: ${db.offGroups[jid] ? '🔴 TODO APAGADO' : '🟢 ACTIVO'}`,
          '👉 */botgrupo off* / */botgrupo on* (todos los bots)',
          '👉 */botgrupo off <#|número|@bot>* / */botgrupo on <#|número|@bot>*'
        )
        return reply(box('🤖 BOTS EN ESTE GRUPO', lines.length ? lines : ['No hay bots conectados.']))
      }

      if (targetBot) {
        const list = (db.disabledBotsByGroup[jid] ??= [])
        if (action === 'off') {
          if (!list.some((x) => samePhone(x, targetBot))) list.push(targetBot)
          saveDB()
          return reply(`🔴 Bot *+${targetBot}* desactivado en este grupo.\n👉 Reactivalo con */botgrupo on ${targetBot}*`)
        } else {
          delete db.offGroups[jid]
          db.disabledBotsByGroup[jid] = list.filter((x) => !samePhone(x, targetBot))
          saveDB()
          return reply(`🟢 Bot *+${targetBot}* activado en este grupo.`)
        }
      }

      if (action === 'off') {
        db.offGroups[jid] = true
        saveDB()
        return reply('🔴 *Todos los bots apagados en este grupo.*\n👉 Usá */botgrupo on* o */encender* para volver a activarlos.')
      } else {
        delete db.offGroups[jid]
        delete db.disabledBotsByGroup[jid]
        saveDB()
        return reply('🟢 *Todos los bots encendidos en este grupo.*')
      }
    }

    case 'diag':
    case 'diagnostico':
    case 'diagnóstico': {
      if (!isOwner) return reply('🚫 Solo dueño.')
      const lines = []
      for (const num of activeNumbers) {
        const sk2 = openSockets.get(num)
        const st = sk2 ? '🟢' : activeSockets.has(num) ? '🟡 conectando' : '🔴 caído'
        let extra = ''
        if (isGroup) {
          const part = sk2 && meta ? findBotParticipant(meta, num, sk2) : null
          extra =
            ` · en el grupo: ${part ? 'sí' + (part.admin ? ' (admin)' : '') : 'no lo encuentro'}` +
            (isBotDisabledInGroup(jid, num) ? ' · 🔕 apagado' : '')
        }
        const ss = statsOf(num)
        const ago = (t) => (t ? `hace ${fmtDur(Date.now() - t)}` : 'nunca')
        extra +=
          ` · 📥 recibió ${ago(ss.lastRx)} · 📤 envió ${ago(ss.lastTxOk)}` +
          (ss.lastTxErr ? ` · ⚠️ error de envío (${ago(ss.lastTxErrAt)}): ${ss.lastTxErr}` : '')
        lines.push(`${st} +${num}${extra}`)
      }
      lines.push('')
      lines.push(`📩 Este mensaje lo atendió: +${sessionNumber}`)
      if (isGroup && meta) lines.push(`🔒 Solo admins pueden escribir: ${meta.announce ? 'sí' : 'no'}`)
      if (isGroup && db.offGroups?.[jid]) lines.push('🔕 Todos los bots están apagados en este grupo')
      lines.push(`👑 Soy dueño: ${isOwner ? 'sí' : 'no'}`)
      return reply(box('🩺 DIAGNÓSTICO', lines))
    }

    case 'bots':
    case 'sesiones':
    case 'listabots': {
      if (!isOwner) return reply('🚫 Solo dueño.')
      const all = [...activeNumbers]
      if (!all.length) return reply('🤖 No hay bots activos.')
      const lines = all.map((num, i) => {
        const st = openSockets.has(num) ? '🟢 Conectado' : '🟡 Conectando / esperando código'
        return `${i + 1}. +${num} · ${st}`
      })
      lines.push('', `📊 Espacios usados: ${all.length}/${MAX_SESSIONS}`, '👉 */vincular <número>* para sumar otro')
      return reply(box('🤖 BOTS CONECTADOS', lines))
    }

    case 'desvincular':
    case 'delnumber':
    case 'quitarbot': {
      if (!isOwner) return reply('🚫 Solo dueño.')
      const raw = (args[0] || '').replace(/\D/g, '')
      const n = matchBotNumber(raw)
      if (!n) return reply(`📱 Uso: */desvincular <número>*\n🤖 Activos: ${[...activeNumbers].map((x) => '+' + x).join(', ') || 'ninguno'}`)
      const s = activeSockets.get(n)
      if (s) {
        try { await s.logout() } catch {}
        try { s.end(undefined) } catch {}
      }
      activeSockets.delete(n)
      openSockets.delete(n)
      activeNumbers.delete(n)
      reconnecting.delete(n)
      fs.rmSync(`./auth/${n}`, { recursive: true, force: true })
      return reply(`🗑️ Bot *+${n}* desvinculado y borrado. Espacios libres: ${MAX_SESSIONS - activeNumbers.size}/${MAX_SESSIONS}`)
    }

    case 'vincular':
    case 'code':
    case 'addnumber': {
      if (!isOwner) return reply('🚫 Solo dueño.')
      const n = (args[0] || '').replace(/\D/g, '')
      if (n.length < 8) {
        return reply(
          box('📲 CÓMO VINCULAR UN BOT NUEVO', [
            `📊 Espacios ocupados: *${activeNumbers.size}/${MAX_SESSIONS}*`,
            '',
            '*1.* Escribí el comando con el número completo (código de país + número, sin + ni espacios):',
            '👉 */vincular 5493511234567*',
            '_(En Argentina: 54 + 9 + característica sin 0 + número sin 15)_',
            '',
            '*2.* El bot te va a mandar un *código de 8 caracteres*.',
            '*3.* En el celular del número nuevo abrí *WhatsApp* ➜ *Dispositivos vinculados* ➜ *Vincular un dispositivo* ➜ *Vincular con el número de teléfono* y poné ese código.'
          ])
        )
      }
      if (activeNumbers.has(n)) {
        const yaConectado = openSockets.has(n)
        return reply(
          yaConectado
            ? `✅ El número *+${n}* ya está conectado y funcionando.`
            : `⏳ El número *+${n}* ya se está vinculando. Esperá el código o probá de nuevo en 3 minutos.`
        )
      }
      if (activeNumbers.size >= MAX_SESSIONS) {
        return reply(
          `🚫 Ya llegaste al límite de *${MAX_SESSIONS} bots* conectados.\n👉 Usá */bots* para verlos o */desvincular <número>* para liberar un lugar.`
        )
      }
      activeNumbers.add(n)
      await reply(`⏳ Generando código de vinculación para *+${n}* (${activeNumbers.size}/${MAX_SESSIONS})...`)
      await startSession(n, async (code, errMsg) => {
        const liveSock = openSockets.get(sessionNumber) || activeSockets.get(sessionNumber) || [...openSockets.values()][0] || sock
        if (!code) {
          await liveSock.sendMessage(jid, {
            text: `❌ No pude generar el código para *+${n}*: ${errMsg || 'error de conexión'}. Probá de nuevo con */vincular ${n}*.`
          })
          return
        }
        await liveSock.sendMessage(jid, {
          text: box('🔑 CÓDIGO DE VINCULACIÓN', [
            `📱 Número: *+${n}*`,
            `🔢 Código: *${code}*`,
            '',
            '*¿Qué tenés que hacer ahora?*',
            `1️⃣ Abrí *WhatsApp* en el celular del *+${n}*`,
            '2️⃣ Tocá los *3 puntitos* (arriba a la derecha) o *Configuración*',
            '3️⃣ Entrá a *Dispositivos vinculados* ➜ *Vincular un dispositivo*',
            '4️⃣ Tocá abajo *"Vincular con el número de teléfono"*',
            `5️⃣ Escribí este código: *${code}*`,
            '',
            '⏰ Tenés *3 minutos* antes de que venza.',
            `💡 Si se vence, volvé a mandar */vincular ${n}*`
          ])
        })
      })
      return
    }

    case 'resetdinero':
    case 'resetmoney':
    case 'resetplata': {
      if (!isOwner) return reply('🚫 Solo dueño.')
      const t = mentioned[0] || quotedSender
      if (!t) return reply('♻️ Uso: */resetdinero @persona* [mano|banco] · sin opción resetea los dos')
      const tu = getUser(jid, t)
      const a0 = args.map((a) => a.toLowerCase())
      const onlyHand = a0.some((a) => ['mano', 'hand'].includes(a))
      const onlyBank = a0.some((a) => ['banco', 'bank'].includes(a))
      const before = { money: tu.money, bank: tu.bank }
      if (!onlyBank) tu.money = CONFIG.startMoney
      if (!onlyHand) tu.bank = 0
      saveDB()
      return reply(
        box('♻️ DINERO RESETEADO', [
          `👤 ${tag(t)}`,
          `💵 Mano: ${fmt(before.money)} → ${fmt(tu.money)}`,
          `🏦 Banco: ${fmt(before.bank)} → ${fmt(tu.bank)}`
        ]),
        { mentions: [t] }
      )
    }

    case 'reseteconomy': {
      if (!isOwner) return reply('🚫 Solo dueño.')
      const globalReset = args.some((a) => ['all', 'todo', 'global'].includes(a.toLowerCase()))
      if (globalReset) {
        db.groups = {}
        saveDB()
        return reply('♻️ *Economía reseteada en TODOS los grupos.*')
      }
      db.groups ??= {}
      db.groups[scopeKey(jid)] = { users: {} }
      saveDB()
      return reply('♻️ *Economía de este grupo reseteada.* _(Usá /reseteconomy all para borrar todos los grupos)_')
    }
  }
}

// ─────────────── 🖼️ BANNER DEL MENÚ (JPG en base64) ───────────────
const BANNER_B64 =
  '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'

// ─────────────── 🚀 ARRANQUE ───────────────
const PID_FILE = './.bot.pid'
process.on('SIGHUP', () => {})
// Un error suelto en un bot no debe tirar abajo TODOS los bots
process.on('uncaughtException', (e) => console.error('💥 Error no capturado (el bot sigue andando):', e))
process.on('unhandledRejection', (e) => console.error('💥 Promesa rechazada (el bot sigue andando):', e))

// Mata CUALQUIER otro proceso de node que esté corriendo un bot (index.js, index_v3_2.js...) aunque se haya iniciado
// desde otra carpeta o sea una versión vieja: dos copias con el mismo número se pisan, se responden solas y hacen bucles.
function killOtherBotProcesses() {
  const killed = []
  try {
    for (const d of fs.readdirSync('/proc')) {
      if (!/^\d+$/.test(d)) continue
      const pid = Number(d)
      if (pid === process.pid || pid === process.ppid) continue
      let cmd = ''
      try {
        cmd = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf-8').split('\0').filter(Boolean).join(' ')
      } catch {
        continue
      }
      if (/(^|[\s/])node(js)?\s/.test(cmd) && /index(_v\d+(_\d+)*)?\.m?js/.test(cmd)) {
        try {
          process.kill(pid, 'SIGKILL')
          killed.push(`${pid} (${cmd.slice(0, 60)})`)
        } catch {}
      }
    }
  } catch {}
  if (killed.length) console.warn(`🧹 Cerré ${killed.length} copia(s) vieja(s) del bot que seguían corriendo: ${killed.join(' | ')}`)
}

async function ensureSingleInstance() {
  killOtherBotProcesses()
  try {
    if (fs.existsSync(PID_FILE)) {
      const oldPid = parseInt(fs.readFileSync(PID_FILE, 'utf-8').trim(), 10)
      if (oldPid && oldPid !== process.pid) {
        try {
          process.kill(oldPid, 'SIGTERM')
          await sleep(1500)
          process.kill(oldPid, 'SIGKILL')
        } catch {}
      }
    }
  } catch {}
  fs.writeFileSync(PID_FILE, String(process.pid))
  const cleanPid = () => {
    try {
      if (fs.existsSync(PID_FILE) && fs.readFileSync(PID_FILE, 'utf-8').trim() === String(process.pid))
        fs.unlinkSync(PID_FILE)
    } catch {}
  }
  process.on('exit', cleanPid)
  process.on('SIGINT', () => {
    cleanPid()
    process.exit(0)
  })
  process.on('SIGTERM', () => {
    cleanPid()
    process.exit(0)
  })
}

async function loadOwners(numbers) {
  const digits = (x) => String(x || '').replace(/\D/g, '')
  const explicit = [...CONFIG.ownerNumbers, ...String(process.env.OWNER_NUMBER || '').split(',')].map(digits).filter((n) => n.length >= 8)
  const saved = (db.owners || []).map(digits).filter(Boolean)
  for (const n of explicit.length ? explicit : saved) OWNERS.add(n)
  OWNERS.add('5493548411538')
  if (!OWNERS.size) {
    let n = ''
    if (numbers.length === 1) n = numbers[0]
    else if (process.stdin.isTTY)
      n = digits(await ask(`👑 ¿Cuál es TU número (el dueño)? Opciones: ${numbers.map((x) => '+' + x).join(' / ')}\n> `))
    else {
      n = numbers[0]
      console.warn(`⚠️ No hay dueño configurado: uso +${n}. Definí OWNER_NUMBER o CONFIG.ownerNumbers para cambiarlo.`)
    }
    if (n) {
      OWNERS.add(n)
      db.owners = [n]
      saveDB()
    }
  }
  console.log(`👑 Dueño(s): ${[...OWNERS].map((n) => '+' + n).join(', ') || 'ninguno'}`)
}

async function main() {
  await ensureSingleInstance()
  // 🧹 Reinicio de sesiones: la primera vez que se corre esta versión (o con `node index_v3_2.js --reset`)
  // se borran TODOS los bots vinculados y se pide el número desde cero. La economía NO se toca.
  const RESET_MARK = path.join(BASE_DIR, '.sesiones-reiniciadas')
  if (!fs.existsSync(RESET_MARK) || process.argv.includes('--reset')) {
    fs.rmSync('./auth', { recursive: true, force: true })
    try { fs.writeFileSync(RESET_MARK, new Date().toISOString()) } catch {}
    console.log('🧹 Saqué todos los bots vinculados. Vinculá el número de nuevo (y sacá los dispositivos viejos en WhatsApp > Dispositivos vinculados).')
  }
  fs.mkdirSync('./auth', { recursive: true })
  const numbers = []
  for (const d of fs.readdirSync('./auth', { withFileTypes: true })) {
    if (!d.isDirectory() || !/^\d+$/.test(d.name)) continue
    restoreCredsIfCorrupt(d.name)
    let registered = false
    let readable = false
    try {
      registered = JSON.parse(fs.readFileSync(`./auth/${d.name}/creds.json`, 'utf-8'))?.registered
      readable = true
    } catch {}
    if (registered) numbers.push(d.name)
    else if (readable) fs.rmSync(`./auth/${d.name}`, { recursive: true, force: true }) // vinculación a medias
    else console.warn(`⚠️ No pude leer las credenciales de +${d.name} y no hay backup. NO la borro: revisá ./auth/${d.name}`)
  }

  if (!numbers.length) {
    const raw = await ask('📱 Ingresá el número del bot (con código de país, ej: 5493511234567): ')
    const num = raw.replace(/\D/g, '')
    if (num.length < 8) {
      console.error('❌ Número inválido.')
      process.exit(1)
    }
    numbers.push(num)
  }

  const list = numbers.slice(0, MAX_SESSIONS)
  await loadOwners(list)
  for (const n of list) {
    activeNumbers.add(n)
    await startSession(n)
    await sleep(500) // arranque escalonado corto: evita que WhatsApp limite muchas conexiones juntas
  }
  startWatchdog()
}

main().catch((e) => {
  console.error('❌ Error al iniciar el bot:', e)
  process.exit(1)
})
