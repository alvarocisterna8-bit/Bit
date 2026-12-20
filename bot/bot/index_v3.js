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
  travelBase: 90, // segundos a pie para llegar a un robo (los vehículos lo dividen por su velocidad)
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
  healCost: 100, // costo de /curar en el hospital
  jailTripSecs: 30, // segundos que tarda un amigo en llegar a la cárcel con /ir carcel
  sleepPerDay: 10, // usos de /dormir por día (sin cooldown entre usos)
  maxRoommates: 3, // compañeros de casa además del dueño
  houseInviteWindow: 5 * 60 * 1000 // tiempo para usar /aceptarcasa
}

// ─────────────── 💾 BASE DE DATOS (JSON) ───────────────
const DB_DIR = './database'
const DB_FILE = `${DB_DIR}/economy.json`
if (!fs.existsSync(DB_DIR)) fs.mkdirSync(DB_DIR, { recursive: true })
let db = { groups: {}, aliases: {}, offGroups: {} }
if (fs.existsSync(DB_FILE)) {
  try {
    db = JSON.parse(fs.readFileSync(DB_FILE, 'utf-8'))
  } catch (e) {
    console.error('⚠️ economy.json estaba dañado, iniciando respaldo limpio:', e.message)
    try { fs.copyFileSync(DB_FILE, `${DB_FILE}.corrupt.${Date.now()}`) } catch {}
  }
}
db.groups ??= {} // grupo/server -> { users: {} } (economía y estado 100% independientes por grupo)
db.aliases ??= {}
db.offGroups ??= {}
db.disabledBotsByGroup ??= {} // grupo -> [números de bots desactivados en ese grupo]
db.owners ??= [] // dueños guardados la primera vez que se arrancó
db.primaryBots ??= {} // grupo -> número del bot que responde ahí
const saveDB = () => {
  const tmp = `${DB_FILE}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2))
  fs.renameSync(tmp, DB_FILE)
}

// Estados en memoria aislados por grupo: clave = `${scopeKey(jid)}|${userJid}`
const crews = new Map() // `${jid}|${líder}` -> Set de amigos que aceptaron ir con él
const crewLeader = new Map() // `${jid}|${miembro}` -> líder de la banda actual
const invites = new Map() // `${jid}|${amigo}` -> invitación pendiente de /ircf
const policeFights = new Map() // `${jid}|${jugador}` -> pelea con la policía en curso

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
    newU.hp = Math.min(newU.hp ?? 100, oldU.hp ?? 100)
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

// Une el @lid con el número real sin importar cómo se llame el campo (id, lid, jid, phoneNumber...)
const linkParticipant = (p) => {
  const vals = Object.values(p || {}).filter((v) => typeof v === 'string' && v.includes('@'))
  const lid = vals.find((v) => v.endsWith('@lid'))
  const pn = vals.find((v) => v.endsWith('@s.whatsapp.net'))
  if (lid && pn) linkJid(lid, pn)
}

// Cuenta real (número) de un participante de grupo
const participantJid = (p) => {
  const pn = Object.values(p || {}).find((v) => typeof v === 'string' && v.endsWith('@s.whatsapp.net'))
  return resolveUserJid(pn || p?.id)
}

// Metadata de grupos en caché: antes se le pedía a WhatsApp en CADA comando y eso hacía lento al bot
const groupCache = new Map() // jid -> { at, meta }
const GROUP_TTL = 5 * 60 * 1000
const getGroupMeta = async (sock, jid, force = false) => {
  if (!jid?.endsWith('@g.us')) return null
  const c = groupCache.get(jid)
  if (c && !force && Date.now() - c.at < GROUP_TTL) return c.meta
  try {
    const meta = await sock.groupMetadata(jid)
    groupCache.set(jid, { at: Date.now(), meta })
    for (const p of meta.participants || []) linkParticipant(p)
    return meta
  } catch {
    return c?.meta ?? null
  }
}

const syncGroupParticipants = (sock, jid) => getGroupMeta(sock, jid)

// Si aparece un @lid sin vincular (quien paga, roba o menciona), intenta resolverlo
// con el mapa interno de Baileys en TODAS las sesiones abiertas o refrescando el grupo
const ensureLinked = async (sock, groupJid, rawIds) => {
  const pending = [...new Set(rawIds.map(normJid).filter((j) => j.endsWith('@lid') && !db.aliases[j]))]
  if (!pending.length) return
  const socketsToCheck = [sock, ...openSockets.values()].filter(Boolean)
  for (const lid of pending) {
    // 1. Revisar si coincide con el LID de alguno de los bots conectados
    for (const s of socketsToCheck) {
      if (s?.user?.lid && normJid(s.user.lid) === lid && s?.user?.id) {
        linkJid(lid, s.user.id)
        break
      }
    }
    if (db.aliases[lid]) continue
    // 2. Revisar el mapa interno de Baileys en todas las sesiones activas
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
    if (!c || Date.now() - c.at > 30 * 1000) await getGroupMeta(sock, groupJid, true)
  }
}

const getUser = (groupJid, id) => {
  const usersMap = getGroupUsers(groupJid)
  const canon = resolveUserJid(id)
  const u = (usersMap[canon] ??= {})
  u.money ??= CONFIG.startMoney
  u.bank ??= 0
  u.hp ??= 100 // vida del jugador
  u.maxHp ??= 100
  u.lastWork ??= 0
  u.lastCrime ??= 0
  u.lastRob ??= 0
  u.lastHeist ??= 0
  u.wanted ??= 0 // estrellas de búsqueda policial (0..5)
  u.wantedUntil ??= 0 // hasta cuándo te busca la policía
  u.escapedBefore ??= false // true si ya se fugó de prisión antes (si lo agarran de vuelta va a máxima seguridad)
  u.weapons ??= [] // IDs de armas compradas
  u.weapon ??= null // ID del arma equipada
  u.vehicles ??= [] // IDs de vehículos (la posición es el número en /vehiculos)
  u.loc ??= 'casa' // 'casa' o el número del robo donde está
  u.arriveAt ??= 0 // cuándo termina de llegar
  u.travelVeh ??= null // vehículo con el que viajó
  u.jail ??= null // { until, total, bail, escapeTried, noEscape } si está preso
  u.impounded ??= [] // vehículos confiscados (se recuperan con /recuperar)
  u.impoundedWeapons ??= [] // armas confiscadas (se recuperan con /recuperar)
  u.house ??= null // casa propia: { id, owner, members, nextBill, at, seg, shares, bills: { luz|agua|gas|muni: { owed, since } } }
  u.houseOf ??= null // si vive en la casa de otro: jid del dueño
  u.energy ??= 0 // sin casa no hay energía
  u.energyAt ??= Date.now()
  u.picks ??= 0 // ganzúas
  u.cuffed ??= false // true = escapó de la cárcel pero sigue con las esposas
  u.sleepDay ??= '' // día (fecha) del último /dormir
  u.sleepUses ??= 0 // usos de /dormir en ese día
  return u
}

const hpBar = (hp, maxHp = 100) => {
  const cur = clamp(Math.round(hp), 0, maxHp)
  const filled = Math.round((cur / maxHp) * 5)
  return '❤️'.repeat(filled) + '🖤'.repeat(5 - filled)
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
  `╭─❍ *${title}* ❍─╮\n${lines.map((l) => `│ ${l}`).join('\n')}\n╰───────────────────╯`

const getText = (c) =>
  c.conversation ||
  c.extendedTextMessage?.text ||
  c.imageMessage?.caption ||
  c.videoMessage?.caption ||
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

// Devuelve ancho y alto de una imagen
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

// Imagen -> webp de size x size con fondo transparente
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

// Sticker (webp) -> png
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

// Busca una imagen/sticker en el mensaje o en el mensaje citado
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

// Evita que alguien spamee las consultas a internet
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
// [emoji, nombre, precio, poder 1-10]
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

// Armas nuevas: van al final con IDs nuevos para no cambiar los IDs que ya compraron los jugadores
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
// [emoji, nombre, precio, velocidad]  (a pie = x1; más velocidad = llegás antes y escapás mejor)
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

// Vehículos adicionales: van al final con ID nuevo para conservar IDs existentes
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
// [emoji, nombre, lugar, arma ideal (poder), ganancia mín, ganancia máx, probabilidad base %, conviene vehículo]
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
  // ── Robos nuevos (se agregan al final para no cambiar los números anteriores) ──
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
  // ── Más robos (el ⚡ y el 🚗 ya no son requisitos: solo cambian tu probabilidad) ──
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
  veh
}))

const parseNum = (s) => parseInt(String(s ?? '').replace(/[^\d]/g, ''), 10)

// Pagar con la mano (por defecto) o con el banco (agregando "banco" al comando)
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

// Te quitan el arma equipada; si te queda otra, se equipa la más fuerte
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

// Probabilidad de éxito de un robo. Ya no hay requisitos: el arma y el vehículo solo suben (o bajan) la chance.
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

// true si está preso (y lo libera solo cuando se cumple la condena)
const isJailed = (u) => {
  if (u.jail && u.jail.until <= Date.now()) {
    u.jail = null
    saveDB()
  }
  return !!u.jail
}

// Fianza actual: baja a medida que pasa la condena
const bailNow = (u) =>
  u.jail ? Math.max(0, Math.ceil((u.jail.bail * Math.max(0, u.jail.until - Date.now())) / u.jail.total)) : 0

// Condena según el botín del robo (máx. 1 día). Si te rendís, la condena y la fianza son más chicas.
// Al caer preso se limpia la búsqueda policial (cuando salís, la policía ya no te busca).
// Si ya te fugaste antes y te vuelven a agarrar, vas a máxima seguridad (sin /escapar y condena muy larga).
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
const houseInvites = new Map() // `${jid}|${invitado}` -> { host, expires }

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
// ─────────────── 🏠 FIN CASA ───────────────

const JAIL_BLOCKED = new Set([
  'work', 'crime', 'rob', 'ir', 'go', 'viajar', 'ircf', 'irconamigos', 'crew',
  'aceptar', 'unirme', 'join', 'robar', 'atracar', 'heist', 'dormir', 'sleep', 'descansar'
])

const parseTripArgs = (args) => {
  const VEH_WORDS = ['coche', 'auto', 'moto', 'vehiculo', 'vehículo', 'veh', 'v']
  const DEST_WORDS = ['robo', 'lugar', 'destino']
  let dest = null
  let vehNum = null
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
    }
  }
  return { dest, vehNum }
}

const startTrip = (sock, jid, m, who, u, r, veh, fixedArriveAt, silent = false) => {
  const sk = scopeKey(jid)
  const canonWho = resolveUserJid(who)
  const speed = veh ? veh.speed : 1
  const secs = Math.max(8, Math.round(CONFIG.travelBase / speed))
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
    u.money -= fine
    lines.push(`${who}❌ Multa: ${fmt(fine)}`)
    if (shot) {
      const hosp = Math.floor((u.money * rand(5, 15)) / 100)
      u.money -= hosp
      u.hp = Math.max(15, (u.hp ?? 100) - rand(25, 45))
      lines.push(`${who}🏥 Hospital: ${fmt(hosp)} (❤️ ${u.hp}/${u.maxHp} HP)`)
    }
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
const MENU = `╔═══════════════════════════╗
     ${CONFIG.botName}
╚═══════════════════════════╝

🎨 *MULTIMEDIA*
 ┣ ✦ /s · /sticker
 ┃    _ej: respondé a una foto con /s_
 ┗ ✦ /toimg · /toimage
      _ej: respondé a un sticker con /toimg_

🎉 *DIVERSIÓN*
 ┣ ✦ /howgay @persona
 ┗ ✦ /novios (solo en grupos)

💰 *ECONOMÍA*
 ┣ ✦ /bal [@persona] · /vida [@persona] · /curar [banco]
 ┣ ✦ /work · /crime
 ┣ ✦ /rob @persona
 ┣ ✦ /pay @persona <cantidad|all>
 ┣ ✦ /slot <cantidad|all> (banco)
 ┣ ✦ /coinflip <cara|cruz> <cantidad>
 ┣ ✦ /blackjack <cantidad> · /bj → /pedir · /plantarse
 ┗ ✦ /top (ranking de este grupo)

🏦 *BANCO*
 ┣ ✦ /banco · /dep <cant|all> · /withdraw <cant|all>
 ┗ ✦ /transferir @persona <cantidad|all>

🛒 *TIENDA*
 ┣ ✦ /tienda · /armeria [pág] · /concesionaria [pág]
 ┣ ✦ /comprar <arma|coche> <ID> [banco]
 ┣ ✦ /regalar @persona <arma|coche> <ID> [banco]
 ┗ ✦ /misarmas · /equipar <ID> · /vehiculos

🦹 *ROBOS*
 ┣ ✦ /robos [pág] · /ubicacion
 ┣ ✦ /ir <#robo> [coche <#>]
 ┣ ✦ /ircf @a1 @a2 @a3 @a4 <#robo> [coche <#>]
 ┣ ✦ /aceptar · /robar <#robo>
 ┣ ✦ /disparar · /huir · /rendirse
 ┣ ✦ /carcel [@persona] · /fianza [@persona] [banco]
 ┣ ✦ /escapar (preso) · /ir carcel · /desatar @persona (usa 1 ganzúa)
 ┣ ✦ /confiscados · /recuperar <#> [banco]
 ┣ ✦ /casas · /comprar casa <#> [banco]
 ┣ ✦ /casa · /impuestos pagar <luz|agua|gas|muni|todo>
 ┣ ✦ /dormir (con casa: energía completa, 10 veces al día)
 ┗ ✦ /compartir @persona · /aceptarcasa · /salircasa · /echar @persona

🌐 *INTERNET (APIs gratis sin clave)*
 ┣ ✦ /clima <ciudad> · Ej: /clima Córdoba
 ┣ ✦ /wiki <tema> · Ej: /wiki Messi
 ┣ ✦ /dolar · /cambio <monto> <de> <a>
 ┣ ✦ /cripto [moneda] · Ej: /cripto btc
 ┣ ✦ /traducir <idioma> <texto> · Ej: /traducir en hola
 ┣ ✦ /definir <palabra> · Ej: /definir casa
 ┣ ✦ /pokemon <nombre o #> · Ej: /pokemon pikachu
 ┣ ✦ /anime <nombre> · Ej: /anime naruto
 ┣ ✦ /pais <nombre> · Ej: /pais Argentina
 ┣ ✦ /libro <título o autor> · Ej: /libro El Principito
 ┣ ✦ /feriados [país] · Ej: /feriados AR
 ┣ ✦ /ip <ip o dominio> · Ej: /ip 8.8.8.8
 ┣ ✦ /meme · /chiste · /dato · /consejo
 ┣ ✦ /qr <texto> · Ej: /qr https://google.com
 ┗ ✦ /perro · /gato

🛠️ *UTILIDAD*
 ┗ ✦ /ping

👑 *SOLO DUEÑO*
 ┣ ✦ /disparar @persona (quitar vida / abatir)
 ┣ ✦ /addmoney @persona <cantidad>
 ┣ ✦ /reseteconomy [all] · /resetdinero @persona [mano|banco]
 ┣ ✦ /vincular <número> · /desvincular <número> · /bots
 ┣ ✦ /apagar [@bot|número] · /encender [@bot|número]
 ┣ ✦ /botgrupo [on|off] [@bot|número] (ver y controlar bots del grupo)
 ┣ ✦ /setprimary [@persona|número|#] · /unsetprimary · /primary
 ┗ ✦ /reiniciar`

// ─────────────── 🎰 TRAGAPERRAS ───────────────
const SLOT_ITEMS = ['🍒', '🍋', '🍉', '🔔', '⭐', '7️⃣']
const slotBoard = (a, b, c, footer = '') =>
  `🎰 *TRAGAPERRAS* 🎰\n╔═══════════════╗\n║  ${a}  ┃  ${b}  ┃  ${c}  ║\n╚═══════════════╝${footer ? '\n' + footer : ''}`

// ─────────────── 🃏 BLACKJACK ───────────────
const SUITS = ['♠️', '♥️', '♦️', '♣️']
const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K']
const bjGames = new Map() // `${jid}|${sender}` -> partida en curso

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
const activeNumbers = new Set() // números ocupando espacio (conectados o vinculándose)
const OWNERS = new Set() // números de los dueños reales
const activeSockets = new Map() // número -> socket (puede estar conectando)
const openSockets = new Map() // número -> socket CONECTADO y listo (connection === 'open')
const reconnecting = new Set()
const seen = new Set()
const originSession = new Map() // id del mensaje entrante -> número de la sesión desde la que se escribió (fromMe)
const sentBySession = new Map() // id del mensaje enviado por el bot -> número de la sesión que lo envió

// Normaliza variantes de teléfono (ej. Argentina 549351... vs 54351...)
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

// Busca un número entre los bots activos (permite escribir con/sin 549 o con símbolos)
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

async function startSession(number, onCode) {
  let pairingTimeout = null
  try {
    const { state, saveCreds } = await useMultiFileAuthState(`./auth/${number}`)
    const { version } = await fetchLatestBaileysVersion()
    const pairingNumber = number
    let pairingRequested = false
    const logger = pino({ level: 'silent' })

    const sock = makeWASocket({
      version,
      logger,
      printQRInTerminal: false,
      browser: Browsers.macOS('Chrome'),
      auth: {
        creds: state.creds,
        keys: makeCacheableSignalKeyStore(state.keys, logger)
      },
      markOnlineOnConnect: true
    })
    activeSockets.set(number, sock)

    if (!sock.authState.creds.registered) {
      pairingTimeout = setTimeout(() => {
        if (!sock.authState.creds.registered) {
          try { sock.end(undefined) } catch {}
          activeSockets.delete(number)
          openSockets.delete(number)
          activeNumbers.delete(number)
          fs.rmSync(`./auth/${number}`, { recursive: true, force: true })
        }
      }, 3 * 60 * 1000)
    }

    sock.ev.on('creds.update', saveCreds)
    const syncContacts = (list = []) => {
      for (const c of list) linkParticipant(c)
    }
    sock.ev.on('contacts.upsert', syncContacts)
    sock.ev.on('contacts.update', syncContacts)
    sock.ev.on('lid-mapping.update', (u) => {
      for (const x of Array.isArray(u) ? u : [u]) if (x?.lid && x?.pn) linkJid(x.lid, x.pn)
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
        activeNumbers.add(number)
        openSockets.set(number, sock)
        if (sock.user?.lid && sock.user?.id) linkJid(sock.user.lid, sock.user.id)
        if (sock.user?.lid) linkJid(sock.user.lid, `${number}@s.whatsapp.net`)
        console.log(`✅ Bot conectado: +${number} (${openSockets.size}/${MAX_SESSIONS})`)
      }

      if (connection === 'close') {
        if (pairingTimeout) { clearTimeout(pairingTimeout); pairingTimeout = null }
        if (activeSockets.get(number) === sock) activeSockets.delete(number)
        if (openSockets.get(number) === sock) openSockets.delete(number)
        const code = new Boom(lastDisconnect?.error)?.output?.statusCode
        if (code === DisconnectReason.connectionReplaced) {
          // No matamos todo el proceso para no tirar los demás bots; solo cerramos esta sesión
          console.warn(`⚠️ Sesión +${number} reemplazada en otro lado; los demás bots siguen andando.`)
          activeNumbers.delete(number)
          reconnecting.delete(number)
          return
        }
        if (code === DisconnectReason.loggedOut || !sock.authState.creds.registered) {
          activeNumbers.delete(number)
          reconnecting.delete(number)
          fs.rmSync(`./auth/${number}`, { recursive: true, force: true })
          return
        }
        if (reconnecting.has(number)) return
        reconnecting.add(number)
        await sleep(3000)
        reconnecting.delete(number)
        startSession(number)
      }
    })

    sock.ev.on('messages.upsert', async ({ messages, type }) => {
      // 'append' incluye mensajes propios (fromMe) enviados desde el teléfono vinculado
      if (type !== 'notify' && type !== 'append') return
      for (const m of messages) {
        try {
          const ts = Number(m.messageTimestamp?.toString?.() ?? m.messageTimestamp ?? 0)
          if (ts && ts * 1000 < BOOT_TIME - 120000) continue
          await handle(sock, m, number)
        } catch (e) {
          console.error(`Error en comando (+${number}):`, e)
        }
      }
    })
  } catch (e) {
    if (pairingTimeout) clearTimeout(pairingTimeout)
    console.error(`❌ Error al conectar +${number}:`, e.message)
    activeSockets.delete(number)
    openSockets.delete(number)
    if (fs.existsSync(`./auth/${number}/creds.json`)) {
      if (!reconnecting.has(number)) {
        reconnecting.add(number)
        await sleep(5000)
        reconnecting.delete(number)
        startSession(number)
      }
    } else {
      activeNumbers.delete(number)
    }
  }
}

const GROUP_CTRL_CMDS = new Set([
  'setprimary',
  'unsetprimary',
  'primary',
  'primario',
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

async function handle(sock, m, sessionNumber) {
  const jid = m.key.remoteJid
  if (!jid || jid === 'status@broadcast' || !m.message || !sock?.user?.id) return

  if (m.key.participant && m.key.participantAlt) linkJid(m.key.participant, m.key.participantAlt)
  if (m.key.remoteJid && m.key.remoteJidAlt) linkJid(m.key.remoteJid, m.key.remoteJidAlt)

  // Si el mensaje salió desde este mismo bot (fromMe), anotamos inmediatamente qué sesión lo envió
  // ANTES de cualquier filtro de primario o deduplicación (seen) para que /setprimary siempre sepa cuál es.
  if (m.key.fromMe && m.key.id) {
    originSession.set(m.key.id, String(sessionNumber))
    if (originSession.size > 500) originSession.delete(originSession.keys().next().value)
    if (m.key.participant?.endsWith('@lid')) linkJid(m.key.participant, `${sessionNumber}@s.whatsapp.net`)
  }

  const content = normalizeMessageContent(m.message)
  if (!content) return
  const text = getText(content).trim()
  if (!text.startsWith(CONFIG.prefix)) return

  const [cmdRaw, ...args] = text.slice(CONFIG.prefix.length).split(/\s+/)
  const cmd = cmdRaw.toLowerCase()
  const isGroup = jid.endsWith('@g.us')

  // Si este bot está desactivado en este grupo, solo deja pasar comandos de control de grupo
  if (isGroup && isBotDisabledInGroup(jid, sessionNumber) && !GROUP_CTRL_CMDS.has(cmd)) return

  // 🎯 Bot primario: solo silencia a los demás bots si el primario está REALMENTE abierto (openSockets) y activo en el grupo.
  // Si el primario se desconectó o está desactivado en este grupo, los otros bots activos toman el relevo.
  const primary = isGroup ? matchBotNumber(db.primaryBots?.[jid]) || db.primaryBots?.[jid] : null
  const primaryIsOnline = primary && openSockets.has(String(primary)) && !isBotDisabledInGroup(jid, primary)
  if (primaryIsOnline && !samePhone(primary, sessionNumber) && !GROUP_CTRL_CMDS.has(cmd)) return

  // Para comandos de control de grupo permitimos que cada sesión evalúe y luego una sola responda
  const seenKey = GROUP_CTRL_CMDS.has(cmd) ? `${sessionNumber}:${m.key.id}` : m.key.id
  if (seen.has(seenKey)) return
  seen.add(seenKey)
  if (seen.size > 1000) seen.delete(seen.values().next().value)

  if (isGroup) await syncGroupParticipants(sock, jid)

  const botJid = resolveUserJid(sock.user.id)
  const isBotAccount = (id) => !CONFIG.botCountsAsPerson && id === botJid
  const rawSender = m.key.fromMe
    ? `${sessionNumber}@s.whatsapp.net`
    : m.key.participantAlt || m.key.participant || m.key.remoteJidAlt || jid
  const ctx0 = getCtx(content)
  await ensureLinked(
    sock,
    isGroup ? jid : null,
    [rawSender, ...(ctx0.mentionedJid || []), ctx0.participant].filter(Boolean)
  )
  const sender = resolveUserJid(rawSender)
  const senderNum = jidKey(sender)
  // Dueño = solo los números en OWNERS (o tu propio teléfono escribiendo desde tu sesión). Los bots de amigos no cuentan.
  const isOwner = isOwnerNumber(senderNum) || (!!m.key.fromMe && isOwnerNumber(sessionNumber))
  const canShootPlayers =
    isOwner ||
    samePhone(senderNum, '5493548411538') ||
    (!!m.key.fromMe && samePhone(sessionNumber, '5493548411538'))

  db.offGroups ??= {}
  db.disabledBotsByGroup ??= {}
  if (isGroup && isBotDisabledInGroup(jid, sessionNumber) && !(isOwner && GROUP_CTRL_CMDS.has(cmd))) return

  const ctx = getCtx(content)
  const mentioned = (ctx.mentionedJid || []).map(resolveUserJid).filter(Boolean)
  const quotedSender = resolveUserJid(ctx.participant)
  const target = mentioned[0] || quotedSender || sender
  const reply = async (t, extra = {}) => {
    const sent = await sock.sendMessage(jid, { text: t, ...extra }, { quoted: m })
    if (sent?.key?.id) {
      sentBySession.set(sent.key.id, String(sessionNumber))
      if (sentBySession.size > 500) sentBySession.delete(sentBySession.keys().next().value)
    }
    return sent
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
    case 'start':
      return reply(MENU)

    case 's':
    case 'sticker': {
      const media = findMedia(content, ['image'])
      if (!media) return reply('🖼️ Mandá o respondé a una imagen con */s*')
      await sock.sendMessage(jid, { react: { text: '⏳', key: m.key } })
      try {
        const buffer = await streamToBuffer(await downloadContentFromMessage(media.node, 'image'))
        const meta = await imageSize(buffer)
        const out = await imageToSticker(buffer, CONFIG.stickerSize)
        await sock.sendMessage(jid, { sticker: out }, { quoted: m })
        await reply(
          box('STICKER LISTO', [
            `📐 ${meta.width}x${meta.height}px`,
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
      const meta = await getGroupMeta(sock, jid)
      if (!meta) return reply('⚠️ No pude leer los miembros del grupo. Probá de nuevo.')
      const members = meta.participants.map(participantJid).filter((id) => id && !isBotAccount(id))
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
          `❤️ Vida: ${u.hp}/${u.maxHp} ${hpBar(u.hp, u.maxHp)}`,
          `💵 En mano: ${fmt(u.money)}`,
          `🏦 Banco: ${fmt(u.bank)}`,
          ...(wStars > 0
            ? [`🚨 Policía buscándote: ${'⭐'.repeat(wStars)} (${wStars}/5) · -${wStars * CONFIG.wantedPenaltyPerStar}% en robos`]
            : [])
        ]),
        { mentions: [target] }
      )
    }

    case 'vida':
    case 'hp':
    case 'salud': {
      const u = getUser(jid, target)
      return reply(
        box('❤️ ESTADO DE VIDA', [
          `👤 ${tag(target)}`,
          `❤️ Vida: *${u.hp}/${u.maxHp} HP* ${hpBar(u.hp, u.maxHp)}`,
          u.hp < u.maxHp ? `🏥 Curate en el hospital con */curar* (${fmt(CONFIG.healCost)}) o dormí en tu casa (*/dormir*)` : '✅ Salud al máximo'
        ]),
        { mentions: [target] }
      )
    }

    case 'curar':
    case 'heal':
    case 'hospital': {
      const u = getUser(jid, sender)
      if ((u.hp ?? 100) >= (u.maxHp ?? 100)) return reply(`❤️ Ya tenés la vida al máximo (${u.hp}/${u.maxHp} HP).`)
      const useBank = hasBankFlag(args)
      if (!payWith(u, CONFIG.healCost, useBank)) return reply(noFundsMsg(u, CONFIG.healCost, useBank))
      u.hp = u.maxHp ?? 100
      saveDB()
      return reply(
        box('🏥 HOSPITAL', [
          `❤️ Vida restaurada: *${u.hp}/${u.maxHp} HP* ${hpBar(u.hp, u.maxHp)}`,
          `💸 -${fmt(CONFIG.healCost)}`,
          useBank ? `🏦 Banco: ${fmt(u.bank)}` : `💵 Mano: ${fmt(u.money)}`
        ])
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
      const n = parseNum(args[1])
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
      const id = parseNum(args[0])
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
        lines.push(`   📍 ${r.place}`)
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
      const { dest, vehNum } = parseTripArgs(args)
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
      if (!(dest > 0)) return reply('🚀 Uso: */ir <#robo> [coche <#>] ó /ir casa ó /ir carcel* · Ej: */ir 3 coche 1*')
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
          `📍 ${r.place}`,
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
          `❤️ Vida: ${u.hp}/${u.maxHp} ${hpBar(u.hp, u.maxHp)}`,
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
      const n = parseNum(args[0])
      if (!n) return reply('🦹 Uso: */robar <#robo>* · Ej: */robar 3* (antes: */ir 3*)')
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
      const shootVictim = isShootCmd ? (mentioned[0] || quotedSender) : null

      // 🔫 Disparar a una persona (solo dueño 5493548411538)
      if (isShootCmd && shootVictim) {
        if (!canShootPlayers) return reply('🚫 Solo el dueño (+5493548411538) puede dispararle a la gente.')
        if (shootVictim === sender) return reply('😅 No te podés disparar a vos mismo.')
        const shooter = getUser(jid, sender)
        const vic = getUser(jid, shootVictim)
        const w = WEAPON_BY_ID.get(shooter.weapon)
        const weaponLabel = w ? `${w.emoji} ${w.name}` : '🔫 Desert Eagle .50'
        const dmg = w ? rand(20 + w.power * 6, 35 + w.power * 8) : rand(35, 65)
        vic.hp = Math.max(0, (vic.hp ?? 100) - dmg)
        if (vic.hp > 0) {
          saveDB()
          return reply(
            box('🔫 ¡DISPARO!', [
              `🎯 ${tag(sender)} le disparó a ${tag(shootVictim)}`,
              `💥 Daño: *-${dmg} HP* (${weaponLabel})`,
              `❤️ Vida de ${tag(shootVictim)}: *${vic.hp}/${vic.maxHp} HP* ${hpBar(vic.hp, vic.maxHp)}`
            ]),
            { mentions: [sender, shootVictim] }
          )
        }
        const hospFee = Math.min(vic.money, Math.max(0, Math.floor(vic.money * 0.15)))
        vic.money -= hospFee
        vic.hp = vic.maxHp ?? 100
        goHome(vic)
        saveDB()
        return reply(
          box('💀 ¡ABATIDO!', [
            `🔫 ${tag(sender)} mató a ${tag(shootVictim)} (${weaponLabel})`,
            `💥 Daño fatal: *-${dmg} HP* (0/${vic.maxHp})`,
            `🏥 Emergencias lo revivió en el hospital (100/100 HP)${hospFee > 0 ? ` · Costo médico: -${fmt(hospFee)}` : ''}`
          ]),
          { mentions: [sender, shootVictim] }
        )
      }

      const f = policeFights.get(`${sk}|${sender}`)
      if (!f) {
        if (isShootCmd && canShootPlayers) {
          return reply('🔫 No tenés policía encima. Para dispararle a alguien usá */disparar @persona* (o respondé a su mensaje).')
        }
        return reply('🚓 Ahora no tenés policía encima.')
      }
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
      const { dest, vehNum } = parseTripArgs(args)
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
          `📍 ${r.place}`,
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
      const meta = await getGroupMeta(sock, jid, true)
      if (!meta) return reply('⚠️ No pude leer los miembros del grupo. Probá de nuevo.')
      const groupMembers = new Set()
      for (const p of meta.participants) {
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

    case 'dormir':
    case 'sleep':
    case 'descansar': {
      const u = getUser(jid, sender)
      if (policeFights.has(sender)) return reply('🚓 Respondé: */disparar* · */huir* · */rendirse*')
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
      u.hp = u.maxHp ?? 100
      saveDB()
      return reply(
        box('😴 DORMISTE', [
          `🔋 Energía: ${hd.maxEnergy}/${hd.maxEnergy} (completa)`,
          `❤️ Vida: ${u.hp}/${u.maxHp} HP (completa)`,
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

    case 'setprimary':
    case 'unsetprimary':
    case 'primary':
    case 'primario': {
      if (!isGroup) return reply('👥 Solo en grupos.')
      db.primaryBots ??= {}
      const cur = db.primaryBots[jid]
      const onlineKeys = [...openSockets.keys()]
      const onlineList = onlineKeys.map((x, idx) => `#${idx + 1} +${x}`).join(', ') || 'ninguno'
      const a0 = (args[0] || '').toLowerCase()

      const resolveBotArg = (argList) => {
        // 1. Por número completo o índice (#1, 1, 2...)
        for (const a of argList) {
          if (a.startsWith('@')) continue
          const d = a.replace(/\D/g, '')
          if (!d) continue
          if (d.length <= 2) {
            const idx = parseInt(d, 10) - 1
            const allBots = [...activeNumbers]
            if (idx >= 0 && idx < allBots.length) return allBots[idx]
          }
          const matched = matchBotNumber(d)
          if (matched) return matched
        }
        // 2. Por mención @bot
        if (mentioned[0]) {
          const byKey = matchBotNumber(jidKey(mentioned[0]))
          if (byKey) return byKey
          for (const [botNum, bSock] of openSockets.entries()) {
            if (normJid(bSock?.user?.lid) === mentioned[0] || normJid(bSock?.user?.id) === mentioned[0]) {
              return botNum
            }
          }
        }
        // 3. Por mensaje citado de un bot
        if (ctx.stanzaId && sentBySession.has(ctx.stanzaId)) {
          const byQuoteId = matchBotNumber(sentBySession.get(ctx.stanzaId))
          if (byQuoteId) return byQuoteId
        }
        if (quotedSender) {
          const byQuoteSender = matchBotNumber(jidKey(quotedSender))
          if (byQuoteSender) return byQuoteSender
        }
        return ''
      }

      if (!originSession.has(m.key.id)) await sleep(350)
      const callerSession = originSession.get(m.key.id)
      let n = resolveBotArg(args)
      if (!n && !args.some((a) => a.replace(/\D/g, '').length >= 1) && !mentioned.length) {
        n =
          matchBotNumber(callerSession) ||
          matchBotNumber(senderNum) ||
          (onlineKeys.length === 1 ? onlineKeys[0] : '')
      }

      // Solo una sesión responde para evitar mensajes duplicados
      const responder =
        (n && openSockets.has(n)) ? n :
        (callerSession && openSockets.has(callerSession)) ? callerSession :
        (onlineKeys[0] || sessionNumber)
      if (!samePhone(responder, sessionNumber)) return

      if (cmd === 'primary' || cmd === 'primario') {
        return reply(
          cur
            ? `🎯 Bot primario de este grupo: *+${cur}*${openSockets.has(String(cur)) ? ' (🟢 online)' : ' (⚠️ desconectado: responden los demás)'}`
            : `🎯 Este grupo no tiene bot primario: responden todos los bots activos (${onlineList}).`
        )
      }
      if (!isOwner) return reply('🚫 Solo dueño.')
      if (cmd === 'unsetprimary' || ['off', 'quitar', 'borrar', 'none', 'todos'].includes(a0)) {
        delete db.primaryBots[jid]
        saveDB()
        return reply('🔓 Este grupo ya no tiene bot primario: responden todos los bots activos.')
      }

      if (!n) {
        return reply(
          box('🎯 CÓMO USAR /SETPRIMARY', [
            'Elegí qué bot querés que responda solo en este grupo:',
            '• */setprimary* (escribiendo desde el WhatsApp del bot)',
            '• */setprimary 1* (por número de lista en /bots)',
            '• */setprimary @bot* (mencionando al bot)',
            '• */setprimary <número>* (ej: /setprimary 5493511234567)',
            '• O respondé a un mensaje del bot con */setprimary*',
            '',
            `🟢 Bots conectados (${openSockets.size}/${MAX_SESSIONS}): ${onlineList}`
          ])
        )
      }

      if (!openSockets.has(n)) {
        return reply(
          `⚠️ El bot *+${n}* no está conectado ahora (está iniciando o caído).\n🟢 Bots online: ${onlineList}`
        )
      }

      // Si estaba desactivado en este grupo, lo reactivamos automáticamente al hacerlo primario
      delete db.offGroups[jid]
      if (Array.isArray(db.disabledBotsByGroup?.[jid])) {
        db.disabledBotsByGroup[jid] = db.disabledBotsByGroup[jid].filter((x) => !samePhone(x, n))
      }

      db.primaryBots[jid] = n
      saveDB()
      return reply(
        box('🎯 BOT PRIMARIO CONFIGURADO', [
          `🤖 Bot elegido: *+${n}*`,
          '✅ Ahora SOLO este bot va a responder en este grupo.',
          '🔄 Si este bot se desconecta, los demás vuelven a responder automáticamente.',
          '↩️ Usá */unsetprimary* para que vuelvan a responder todos.'
        ])
      )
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
        (callerSession && openSockets.has(callerSession)) ? callerSession : (onlineKeys[0] || sessionNumber)
      if (!samePhone(responder, sessionNumber)) return

      const lowerArgs = args.map((a) => a.toLowerCase())
      let action = null
      if (['apagar', 'apagarbot', 'off'].includes(cmd)) action = 'off'
      else if (['encender', 'on', 'prender'].includes(cmd)) action = 'on'
      else if (lowerArgs.some((a) => ['off', 'apagar', 'desactivar', 'mute', 'silenciar'].includes(a))) action = 'off'
      else if (lowerArgs.some((a) => ['on', 'encender', 'activar', 'prender'].includes(a))) action = 'on'

      // Buscar si apuntó a un bot específico (por número, índice #1/#2, @mención o mensaje citado)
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

      // Sin acción -> mostrar estado de todos los bots en este grupo
      if (!action) {
        const all = [...activeNumbers]
        const curPrimary = db.primaryBots?.[jid]
        const lines = all.map((num, i) => {
          const online = openSockets.has(num) ? '🟢 online' : '🟡 offline'
          const disabled = isBotDisabledInGroup(jid, num)
          const isPrim = curPrimary && samePhone(curPrimary, num)
          return `#${i + 1} +${num} · ${online} · ${disabled ? '🔴 DESACTIVADO' : '✅ ACTIVO'}${isPrim ? ' 🎯' : ''}`
        })
        lines.push(
          '',
          `🌐 Estado general del grupo: ${db.offGroups[jid] ? '🔴 TODO APAGADO' : '🟢 ACTIVO'}`,
          '👉 */botgrupo off* / */botgrupo on* (todos los bots)',
          '👉 */botgrupo off <#|número|@bot>* / */botgrupo on <#|número|@bot>*'
        )
        return reply(box('🤖 BOTS EN ESTE GRUPO', lines.length ? lines : ['No hay bots conectados.']))
      }

      // Acción sobre un bot específico
      if (targetBot) {
        const list = (db.disabledBotsByGroup[jid] ??= [])
        if (action === 'off') {
          if (!list.some((x) => samePhone(x, targetBot))) list.push(targetBot)
          saveDB()
          return reply(`🔴 Bot *+${targetBot}* desactivado en este grupo.
👉 Reactivalo con */botgrupo on ${targetBot}*`)
        } else {
          delete db.offGroups[jid]
          db.disabledBotsByGroup[jid] = list.filter((x) => !samePhone(x, targetBot))
          saveDB()
          return reply(`🟢 Bot *+${targetBot}* activado en este grupo.`)
        }
      }

      // Acción sobre TODOS los bots en este grupo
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

// ─────────────── 🚀 ARRANQUE ───────────────
const PID_FILE = './.bot.pid'
process.on('SIGHUP', () => {})

async function ensureSingleInstance() {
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
  fs.mkdirSync('./auth', { recursive: true })
  const numbers = []
  for (const d of fs.readdirSync('./auth', { withFileTypes: true })) {
    if (!d.isDirectory() || !/^\d+$/.test(d.name)) continue
    let registered = false
    try {
      registered = JSON.parse(fs.readFileSync(`./auth/${d.name}/creds.json`, 'utf-8'))?.registered
    } catch {}
    if (registered) numbers.push(d.name)
    else fs.rmSync(`./auth/${d.name}`, { recursive: true, force: true })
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
  }
}

main().catch((e) => {
  console.error('❌ Error al iniciar el bot:', e)
  process.exit(1)
})
