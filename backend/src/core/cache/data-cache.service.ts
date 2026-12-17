import { Injectable, Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { Redis } from '@upstash/redis'
import { createHash, randomUUID } from 'node:crypto'
import { readContext } from './read-context'
const READ = `local current=redis.call('GET',KEYS[4])
if not current or current~=ARGV[3] then return 'E'..(current or '') end
local tags=cjson.decode(ARGV[5])
local versions={}
for _,tag in ipairs(tags) do versions[tag]=tostring(redis.call('HGET',KEYS[2],tag) or '0') end
local raw=redis.call('HGET',KEYS[1],ARGV[1])
if raw then
 local entry=cjson.decode(raw)
 if entry.createdAt and tonumber(ARGV[2])-entry.createdAt<tonumber(ARGV[4]) then
  local valid=true
  for tag,version in pairs(entry.versions) do
   if (versions[tag] or tostring(redis.call('HGET',KEYS[2],tag) or '0'))~=version then valid=false; break end
  end
  if valid then
   redis.call('ZADD',KEYS[3],ARGV[2],ARGV[1])
   return 'H'..entry.payload
  end
 end
end
return 'M'..cjson.encode(versions)`
const WRITE = `if redis.call('GET',KEYS[6])~=ARGV[5] then return 0 end
local versions=cjson.decode(ARGV[2])
for tag,version in pairs(versions) do if (redis.call('HGET',KEYS[2],tag) or '0')~=version then return 0 end end
local previous=tonumber(redis.call('HGET',KEYS[4],ARGV[1]) or '0')
local size=string.len(ARGV[3]); local bytes=tonumber(redis.call('GET',KEYS[5]) or '0')-previous+size
redis.call('HSET',KEYS[1],ARGV[1],ARGV[3]); redis.call('HSET',KEYS[4],ARGV[1],size)
redis.call('ZADD',KEYS[3],ARGV[4],ARGV[1])
while redis.call('ZCARD',KEYS[3])>512 or bytes>33554432 do
 local oldest=redis.call('ZRANGE',KEYS[3],0,0)[1]; if not oldest then break end
 bytes=bytes-tonumber(redis.call('HGET',KEYS[4],oldest) or '0')
 redis.call('ZREM',KEYS[3],oldest); redis.call('HDEL',KEYS[1],oldest); redis.call('HDEL',KEYS[4],oldest)
end
redis.call('SET',KEYS[5],bytes); return 1`
const INVALIDATE = `if redis.call('GET',KEYS[2])~=ARGV[1] then return 0 end
for i=2,#ARGV do redis.call('HINCRBY',KEYS[1],ARGV[i],1) end
return 1`
const ROTATE = `local old=redis.call('GET',KEYS[1])
redis.call('SET',KEYS[1],ARGV[2])
if old then for _,suffix in ipairs({'entries','versions','lru','sizes','bytes'}) do
 redis.call('DEL',ARGV[1]..':'..old..':'..suffix)
end end
return 1`
@Injectable()
export class DataCacheService {
  private readonly logger = new Logger(DataCacheService.name)
  private readonly redis?: Redis
  private readonly prefix: string
  private recoveryRequired = false
  private epoch?: string
  private epochPending?: Promise<string>
  private readonly pending = new Map<string, Promise<unknown>>()
  constructor(config: ConfigService) {
    const url = config.get<string>('UPSTASH_REDIS_REST_URL'), token = config.get<string>('UPSTASH_REDIS_REST_TOKEN')
    this.prefix = 'fyimp:data:v1:' + createHash('sha256').update(config.get<string>('SUPABASE_URL') || 'local').digest('hex').slice(0, 16)
    if (url && token && !url.includes('dummy')) this.redis = new Redis({ url, token, automaticDeserialization: false,
      retry: false, signal: () => AbortSignal.timeout(2000) })
  }
  private async resolveEpoch(refresh = false): Promise<string> {
    if (!this.redis) return ''
    if (this.recoveryRequired) {
      const next = randomUUID()
      await this.redis.eval(ROTATE, [this.prefix + ':epoch'], [this.prefix, next])
      this.epoch = next
      this.recoveryRequired = false
      return next
    }
    if (!refresh && this.epoch) return this.epoch
    if (!this.epochPending) {
      this.epochPending = (async () => {
        const epochKey = this.prefix + ':epoch'
        if (!refresh) {
          const existing = await this.redis!.get<string>(epochKey)
          if (existing) { this.epoch = existing; return existing }
        }
        const candidate = randomUUID()
        const created = await this.redis!.set(epochKey, candidate, { nx: true })
        const resolved = created === 'OK' ? candidate : ((await this.redis!.get<string>(epochKey)) || candidate)
        this.epoch = resolved
        return resolved
      })().finally(() => { this.epochPending = undefined })
    }
    return this.epochPending
  }
  private failure() {
    if (!this.recoveryRequired) this.logger.warn('Data cache unavailable; using authoritative reads until cache namespace recovery.')
    this.recoveryRequired = true
    this.epoch = undefined
    const ctx = readContext.getStore()
    if (ctx?.metrics) ctx.metrics.cacheErrors += 1
  }
  async invalidate(tags: readonly string[]): Promise<void> {
    if (!this.redis || !tags.length) return
    const uniqueTags = [...new Set(tags)]
    const started = performance.now()
    try {
      let epoch = await this.resolveEpoch()
      let ok = await this.redis.eval(INVALIDATE, [this.prefix + ':' + epoch + ':versions', this.prefix + ':epoch'], [epoch, ...uniqueTags])
      if (Number(ok) === 0) {
        epoch = await this.resolveEpoch(true)
        await this.redis.eval(INVALIDATE, [this.prefix + ':' + epoch + ':versions', this.prefix + ':epoch'], [epoch, ...uniqueTags])
      }
    } catch { this.failure() }
    finally {
      const ctx = readContext.getStore()
      if (ctx?.metrics) ctx.metrics.cacheMs += performance.now() - started
    }
  }
  async get<T>(key: string, tags: readonly string[], load: () => Promise<T>, force = false): Promise<T> {
    if (!this.redis || !tags.length) return load()
    const metrics = readContext.getStore()?.metrics
    const uniqueTags = [...new Set(tags)]
    const hash = createHash('sha256').update(key).digest('hex')
    const ttlMs = uniqueTags.every(tag => tag === 'catalogue') ? 600000 : 60000
    let epoch = '', base = '', versions: Record<string, string> | undefined
    const cacheStarted = performance.now()
    try {
      epoch = await this.resolveEpoch()
      base = this.prefix + ':' + epoch
      if (!force) {
        for (let attempt = 0; attempt < 2; attempt++) {
          const raw = await this.redis.eval<string[], string>(
            READ,
            [base + ':entries', base + ':versions', base + ':lru', this.prefix + ':epoch'],
            [hash, String(Date.now()), epoch, String(ttlMs), JSON.stringify(uniqueTags)],
          )
          if (typeof raw === 'string' && raw.startsWith('H')) {
            if (metrics) { metrics.cacheHits += 1; metrics.cacheMs += performance.now() - cacheStarted }
            return JSON.parse(raw.slice(1)) as T
          }
          if (typeof raw === 'string' && raw.startsWith('M')) {
            versions = JSON.parse(raw.slice(1)) as Record<string, string>
            break
          }
          if (typeof raw === 'string' && raw.startsWith('E')) {
            const remote = raw.slice(1)
            this.epoch = remote || undefined
            epoch = remote || await this.resolveEpoch(true)
            base = this.prefix + ':' + epoch
            continue
          }
          break
        }
      }
      if (!versions) {
        const values = await this.redis.hmget<Record<string, string | null>>(base + ':versions', ...uniqueTags)
        versions = Object.fromEntries(uniqueTags.map(tag => [tag, String(values?.[tag] ?? '0')]))
      }
      if (metrics) { metrics.cacheMisses += 1; metrics.cacheMs += performance.now() - cacheStarted }
    } catch {
      if (metrics) metrics.cacheMs += performance.now() - cacheStarted
      this.failure()
      return load()
    }
    const pendingKey = base + hash + JSON.stringify(versions)
    if (!force && this.pending.has(pendingKey)) return this.pending.get(pendingKey) as Promise<T>
    const operation = (async () => {
      const value = await load()
      const payload = JSON.stringify(value), entry = JSON.stringify({ versions, payload, createdAt: Date.now() })
      if (Buffer.byteLength(entry) <= 1048576) {
        const writeStarted = performance.now()
        try {
          await this.redis!.eval(WRITE, [base + ':entries', base + ':versions', base + ':lru', base + ':sizes', base + ':bytes', this.prefix + ':epoch'],
            [hash, JSON.stringify(versions), entry, String(Date.now()), epoch])
        } catch { this.failure() }
        finally { if (metrics) metrics.cacheMs += performance.now() - writeStarted }
      }
      return value
    })()
    this.pending.set(pendingKey, operation)
    try { return await operation } finally { if (this.pending.get(pendingKey) === operation) this.pending.delete(pendingKey) }
  }
}
