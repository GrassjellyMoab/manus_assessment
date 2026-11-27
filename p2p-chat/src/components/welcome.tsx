import { useState } from "react"
import { LinkIcon, LockKeyholeIcon, PencilIcon, PlusIcon, SettingsIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { Separator } from "@/components/ui/separator"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { ThemePicker } from "@/components/theme-picker"
import { AvatarPicker } from "@/components/avatar-picker"
import { ProfileAvatar } from "@/components/profile-avatar"
import { forgetProfile, loadProfile, randomIconAvatar, saveProfile, type Profile, type Avatar } from "@/lib/avatars"
import type { JoinOptions } from "@/lib/use-room"

const HOUR = 3600_000
const LIFETIMES: Record<string, string> = { [HOUR]: "1 hour", [24 * HOUR]: "24 hours", [168 * HOUR]: "7 days" }
const parseInvite = (v: string) => v.match(/#r=([A-Za-z0-9_-]{43})/)?.[1] ?? null

type Props = {
  inviteSecret: string | null
  error: string
  onEnter: (o: Omit<JoinOptions, "secret"> & { secret: string | null }) => void
  onInvite: (secret: string) => void
}

export function Welcome({ inviteSecret, error, onEnter }: Props) {
  const saved = loadProfile()
  const [name, setName] = useState(saved?.name ?? "")
  const [avatar, setAvatar] = useState<Avatar | null>(saved?.avatar ?? randomIconAvatar())
  const [remember, setRemember] = useState(true)
  const [approval, setApproval] = useState(true)
  const [ttl, setTtl] = useState(String(24 * HOUR))
  const [relay, setRelay] = useState(false)
  const [mode, setMode] = useState<"new" | "join">("new")
  const [paste, setPaste] = useState("")
  const [pasteErr, setPasteErr] = useState("")
  const [more, setMore] = useState(false)
  const [picking, setPicking] = useState(false)
  const invited = inviteSecret !== null
  const trimmed = name.trim()
  const ready = trimmed.length > 0

  const enter = (secret: string | null) => {
    const profile: Profile = { name: trimmed, avatar }
    if (remember) saveProfile(profile); else forgetProfile()
    onEnter({ secret, profile, relayOnly: relay, create: secret ? null : { approval, ttlMs: Number(ttl) } })
  }
  const go = () => {
    if (!ready) return
    if (invited) return enter(inviteSecret)
    if (mode === "new") return enter(null)
    const s = parseInvite(paste)
    if (!s) return setPasteErr("That doesn't look like an invite link. It should end with #r=…")
    setPasteErr("")
    enter(s)
  }
  const cta = invited ? "Join room" : mode === "new" ? "Create room" : "Join room"

  return (
    <div className="flex min-h-svh flex-col bg-muted/40">
      <div className="flex items-center justify-between gap-3 p-4">
        <div className="flex items-center gap-2 font-semibold">
          <span className="flex size-9 items-center justify-center rounded-full bg-primary text-primary-foreground"><LockKeyholeIcon className="size-4" /></span>
          Private room chat
        </div>
        <ThemePicker />
      </div>
      <div className="flex flex-1 items-start justify-center p-4 pb-10 sm:items-center">
        <Card className="w-full max-w-md">
          <CardHeader>
            <CardTitle className="text-xl">{invited ? "You've been invited" : "Chat privately, in two steps"}</CardTitle>
            <CardDescription>
              {invited
                ? "Tell people who you are, then join. Only people in the room can read what's said."
                : "Messages are scrambled on your device. The server only passes along data it can't read."}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <FieldGroup>
              <section aria-labelledby="s1" className="flex flex-col gap-3">
                <h2 id="s1" className="text-sm font-medium"><span className="mr-2 inline-flex size-5 items-center justify-center rounded-full bg-primary text-xs text-primary-foreground">1</span>Who are you?</h2>
                <div className="flex items-center gap-4">
                  <button type="button" onClick={() => setPicking(true)} aria-label="Change your picture"
                    className="group relative shrink-0 rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    <ProfileAvatar avatar={avatar} name={trimmed} className="size-20" />
                    <span className="absolute -right-1 -bottom-1 flex size-7 items-center justify-center rounded-full border bg-card text-foreground shadow-sm"><PencilIcon className="size-3.5" /></span>
                  </button>
                  <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                    <Input id="name" aria-label="Your name" value={name} maxLength={40} autoComplete="off" placeholder="Your name"
                      onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && go()} />
                    <button type="button" onClick={() => setPicking(true)} className="w-fit text-xs text-muted-foreground underline-offset-4 hover:underline">Change picture</button>
                  </div>
                </div>
              </section>
              <Separator />
              <section aria-labelledby="s2" className="flex flex-col gap-3">
                <h2 id="s2" className="text-sm font-medium"><span className="mr-2 inline-flex size-5 items-center justify-center rounded-full bg-primary text-xs text-primary-foreground">2</span>{invited ? "Ready?" : "What do you want to do?"}</h2>
                {!invited && (
                  <Tabs value={mode} onValueChange={(v) => setMode(v as "new" | "join")}>
                    <TabsList className="grid w-full grid-cols-2">
                      <TabsTrigger value="new"><PlusIcon />Start a room</TabsTrigger>
                      <TabsTrigger value="join"><LinkIcon />Join with a link</TabsTrigger>
                    </TabsList>
                  </Tabs>
                )}
                {!invited && mode === "new" && (
                  <p className="text-sm text-muted-foreground">
                    You'll get a link to share. {approval ? "You approve each person who joins." : "Anyone with the link can join."} The room is deleted after {LIFETIMES[ttl]}.
                  </p>
                )}
                {!invited && mode === "join" && (
                  <Field>
                    <FieldLabel htmlFor="paste" className="sr-only">Invite link</FieldLabel>
                    <Input id="paste" value={paste} placeholder="Paste the invite link here" autoComplete="off" aria-invalid={!!pasteErr}
                      onChange={(e) => { setPaste(e.target.value); setPasteErr("") }} onKeyDown={(e) => e.key === "Enter" && go()} />
                    {pasteErr && <FieldDescription className="text-destructive">{pasteErr}</FieldDescription>}
                  </Field>
                )}
                {invited && <p className="text-sm text-muted-foreground">The room owner may need to let you in.</p>}
              </section>
              {more && (
                <section aria-label="More options" className="flex flex-col gap-4 rounded-lg border bg-muted/40 p-3">
                  {!invited && mode === "new" && (
                    <>
                      <Field orientation="horizontal">
                        <Switch id="approval" checked={approval} onCheckedChange={setApproval} />
                        <div className="flex flex-col gap-1">
                          <FieldLabel htmlFor="approval">Let people in one by one</FieldLabel>
                          <FieldDescription>Anyone with the link waits until you, the owner, approve them.</FieldDescription>
                        </div>
                      </Field>
                      <Field>
                        <FieldLabel htmlFor="ttl">Delete the room after</FieldLabel>
                        <Select value={ttl} onValueChange={setTtl}>
                          <SelectTrigger id="ttl" className="w-full"><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectGroup>
                              {Object.entries(LIFETIMES).map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}
                            </SelectGroup>
                          </SelectContent>
                        </Select>
                      </Field>
                    </>
                  )}
                  <Field orientation="horizontal">
                    <Switch id="relay" checked={relay} onCheckedChange={setRelay} />
                    <div className="flex flex-col gap-1">
                      <FieldLabel htmlFor="relay">Hide my IP address from others</FieldLabel>
                      <FieldDescription>Sends everything through the server instead of directly. The server then sees more traffic details.</FieldDescription>
                    </div>
                  </Field>
                  <Field orientation="horizontal">
                    <Switch id="remember" checked={remember} onCheckedChange={setRemember} />
                    <FieldLabel htmlFor="remember">Remember my name and picture on this device</FieldLabel>
                  </Field>
                </section>
              )}
              {error && (
                <Alert variant="destructive"><AlertTitle>Couldn't connect</AlertTitle><AlertDescription>{error}</AlertDescription></Alert>
              )}
            </FieldGroup>
          </CardContent>
          <CardFooter className="flex-col items-stretch gap-3">
            <Button size="lg" onClick={go} disabled={!ready}>{cta}</Button>
            {!ready && <p className="text-center text-xs text-muted-foreground">Type a name to continue.</p>}
            <Button variant="ghost" size="sm" onClick={() => setMore((m) => !m)} aria-expanded={more}>
              <SettingsIcon data-icon="inline-start" />{more ? "Hide options" : "More options"}
            </Button>
          </CardFooter>
        </Card>
      </div>
      <Dialog open={picking} onOpenChange={setPicking}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Choose your picture</DialogTitle>
            <DialogDescription>Pick a character or use your own photo. You can skip this and change it later.</DialogDescription>
          </DialogHeader>
          <div className="max-h-[65svh] overflow-y-auto p-1">
            <AvatarPicker value={avatar} name={trimmed} onChange={setAvatar} />
          </div>
          <DialogFooter><Button onClick={() => setPicking(false)}>Done</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
