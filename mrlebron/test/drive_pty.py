"""Drives `mrlebron` in a pseudo-terminal like a person would, then prints what the screen showed."""
import os, pty, re, select, subprocess, sys, time

script = sys.argv[1:]  # lines to type
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
master, slave = pty.openpty()
import fcntl, termios, struct
fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack("HHHH", 40, 100, 0, 0))
p = subprocess.Popen([os.path.join(root, "demo", "start.sh")], stdin=slave, stdout=slave, stderr=slave, close_fds=True)
os.close(slave)
buf = b""

def pump(seconds, until=None):
    global buf
    end = time.time() + seconds
    while time.time() < end:
        r, _, _ = select.select([master], [], [], 0.2)
        if r:
            try:
                d = os.read(master, 65536)
            except OSError:
                return
            if not d:
                return
            buf += d
            if until and until.encode() in buf[-4000:]:
                return

pump(8, "lebron")  # splash + header
for line in script:
    wait, text = line.split("|", 1)
    mark = len(buf)
    os.write(master, (text + "\n").encode())
    pump(float(wait), "lebron \u203a")
    time.sleep(0.3)
os.write(master, b"/exit\n")
pump(5)
try:
    p.wait(timeout=5)
except Exception:
    p.kill()

text = buf.decode("utf8", "replace")
print("alt-screen enter:", "\x1b[?1049h" in text, "| leave:", "\x1b[?1049l" in text, "| frames:", text.count("dribbling") , "| ball frames:", text.count(" .---. "))
clean = re.sub(r"\x1b\[[0-9;?]*[A-Za-z]", "", text)
clean = clean.replace("\r", "")
i = clean.rfind("╭")
print(clean[i:])
print("exit code:", p.returncode)
