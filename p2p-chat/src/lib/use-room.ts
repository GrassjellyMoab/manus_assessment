import { useCallback, useEffect, useRef, useState } from "react"
import { ChatClient } from "@/lib/client.js"
import { generateIdentity } from "@/lib/crypto.js"
import type { Avatar, Profile } from "@/lib/avatars"

export type Phase = "idle" | "connecting" | "pending" | "joined" | "ended" | "denied" | "error"

export type Peer = {
  fp: string
  name?: string
  avatar?: Avatar | null
  secure: boolean
  code?: string
  verified: boolean
  link: "relay" | "direct"
}

export type ChatMsg =
  | { id: string; kind: "chat"; mine: boolean; fp: string; name: string; text: string; ts: number; ttl: number; leaving?: boolean }
  | { id: string; kind: "system"; tone: "info" | "warn"; text: string; ts: number }

export type JoinOptions = {
  secret: Uint8Array
  profile: Profile
  relayOnly: boolean
  create: null | { approval: boolean; ttlMs: number }
}

const ERRORS: Record<string, string> = {
  "no-room": "This room doesn't exist or has expired.",
  full: "This room is full.",
  exists: "A room with this key already exists.",
  "connection-failed": "Couldn't reach the server.",
  closed: "The connection closed before you could join.",
}

let counter = 0
const uid = () => `m${Date.now().toString(36)}${(counter++).toString(36)}`

export function useRoom() {
  const [phase, setPhase] = useState<Phase>("idle")
  const [error, setError] = useState("")
  const [peers, setPeers] = useState<Record<string, Peer>>({})
  const [messages, setMessages] = useState<ChatMsg[]>([])
  const [requests, setRequests] = useState<string[]>([])
  const [isOwner, setIsOwner] = useState(false)
  const [expiresAt, setExpiresAt] = useState<number | null>(null)
  const [connected, setConnected] = useState(false)
  const [endReason, setEndReason] = useState("")
  const client = useRef<ChatClient | null>(null)
  const timers = useRef<number[]>([])

  useEffect(() => () => { timers.current.forEach(clearTimeout); client.current?.close() }, [])

  const sys = useCallback((text: string, tone: "info" | "warn" = "info") => {
    setMessages((m) => [...m, { id: uid(), kind: "system", tone, text, ts: Date.now() }])
  }, [])

  const patchPeer = useCallback((fp: string, patch: Partial<Peer>) => {
    setPeers((p) => ({ ...p, [fp]: { ...({ secure: false, verified: false, link: "relay" } as Partial<Peer>), ...p[fp], fp, ...patch } as Peer }))
  }, [])

  const scheduleExpiry = useCallback((id: string, ttl: number) => {
    if (!ttl) return
    timers.current.push(
      window.setTimeout(() => {
        setMessages((m) => m.map((x) => (x.id === id && x.kind === "chat" ? { ...x, leaving: true } : x)))
        timers.current.push(window.setTimeout(() => setMessages((m) => m.filter((x) => x.id !== id)), 220))
      }, ttl * 1000),
    )
  }, [])

  const join = useCallback(async (opts: JoinOptions) => {
    setPhase("connecting")
    setError("")
    try {
      const identity = await generateIdentity()
      const proto = location.protocol === "https:" ? "wss" : "ws"
      const c = new ChatClient({
        url: `${proto}://${location.host}/ws`, identity, secret: opts.secret,
        name: opts.profile.name, avatar: opts.profile.avatar, relayOnly: opts.relayOnly,
      } as never)
      client.current = c
      c.on("peer-join", ({ fp }: { fp: string }) => patchPeer(fp, {}))
        .on("peer-secure", ({ fp, code }: { fp: string; code: string }) => patchPeer(fp, { secure: true, code }))
        .on("peer-profile", ({ fp, name, avatar }: { fp: string; name: string; avatar: Avatar | null }) => {
          setPeers((p) => {
            if (!p[fp]?.name) sys(`${name} joined the room`)
            return { ...p, [fp]: { ...({ secure: false, verified: false, link: "relay" } as Partial<Peer>), ...p[fp], fp, name, avatar } as Peer }
          })
        })
        .on("peer-leave", ({ fp }: { fp: string }) => {
          setPeers((p) => {
            if (p[fp]) sys(`${p[fp].name ?? "Someone"} left the room`)
            const { [fp]: _gone, ...rest } = p
            return rest
          })
        })
        .on("link", ({ fp, link }: { fp: string; link: "relay" | "direct" }) => patchPeer(fp, { link }))
        .on("message", (m: { from: string; name: string; text: string; ts: number; ttl: number }) => {
          const id = uid()
          setMessages((list) => [...list, { id, kind: "chat", mine: false, fp: m.from, name: m.name, text: m.text, ts: Date.now(), ttl: m.ttl }])
          scheduleExpiry(id, m.ttl)
        })
        .on("warn", ({ code }: { code: string }) => sys(`A message couldn't be verified and was dropped (${code}).`, "warn"))
        .on("undelivered", () => sys("Someone is offline. Messages are never stored for offline people.", "warn"))
        .on("join-request", ({ fp }: { fp: string }) => setRequests((r) => (r.includes(fp) ? r : [...r, fp])))
        .on("pending", () => setPhase("pending"))
        .on("joined", (m: { expiresAt: number; owner?: boolean }) => { setIsOwner(!!m.owner); setExpiresAt(m.expiresAt); setPhase("joined"); setConnected(true) })
        .on("denied", () => setPhase("denied"))
        .on("burned", (reason: string) => { setEndReason(reason); setPhase("ended") })
        .on("closed", () => setConnected(false))
      const res = await c.connect({ create: opts.create as never })
      if (res.state === "pending") setPhase("pending")
    } catch (e) {
      const code = (e as Error).message
      setError(ERRORS[code] ?? `Couldn't join (${code}).`)
      setPhase("error")
    }
  }, [patchPeer, scheduleExpiry, sys])

  const send = useCallback(async (text: string, ttl: number) => {
    const c = client.current
    if (!c) return false
    const res = await c.send(text, ttl)
    if (res.length === 0) return false
    const id = uid()
    setMessages((m) => [...m, { id, kind: "chat", mine: true, fp: c.id.fp, name: "You", text, ts: Date.now(), ttl }])
    scheduleExpiry(id, ttl)
    return true
  }, [scheduleExpiry])

  const respond = useCallback((fp: string, ok: boolean) => {
    if (ok) client.current?.approve(fp)
    else client.current?.deny(fp)
    setRequests((r) => r.filter((x) => x !== fp))
  }, [])

  const setVerified = useCallback((fp: string, verified: boolean) => patchPeer(fp, { verified }), [patchPeer])
  const burn = useCallback(() => client.current?.burn(), [])

  const leave = useCallback(() => {
    client.current?.close()
    client.current = null
    timers.current.forEach(clearTimeout)
    timers.current = []
    setPeers({}); setMessages([]); setRequests([]); setPhase("idle"); setConnected(false)
    history.replaceState(null, "", location.pathname)
  }, [])

  return {
    phase, error, peers, messages, requests, isOwner, expiresAt, connected, endReason,
    join, send, respond, setVerified, burn, leave,
  }
}
