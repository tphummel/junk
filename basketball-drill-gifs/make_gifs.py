#!/usr/bin/env python3
"""Draw overhead-court GIFs of basketball drills.

Black dots are players, orange dots are basketballs. Court coordinates are feet:
x runs 0..94 along the court, y runs 0..50 across it, the attacking hoop is at
(88.75, 25). Usage: python3 make_gifs.py <output-dir> [name ...]
"""
import math
import sys
from PIL import Image, ImageDraw

SS = 2          # supersampling
PX = 7          # output pixels per foot
DT = 0.07       # seconds per frame (GIF delays are centiseconds)
HOOP = (88.75, 25.0)
FLOOR = (217, 183, 133)
OOB = (190, 156, 108)
LINE = (255, 255, 255)
RIM = (210, 70, 30)
PLAYER = (17, 17, 17)
BALL = (255, 122, 0)
BALL_EDGE = (138, 59, 0)
PR, BR = 1.7, 1.15   # dot radii in feet


# ---------- motion ----------
def smooth(u):
    return u * u * (3 - 2 * u)


class Mover:
    """A dot that follows keyframes: moves are linear or eased, otherwise it holds still."""

    def __init__(self, x, y):
        self.keys = [(0.0, x, y, False)]

    def pos(self, t):
        k = self.keys
        if t <= k[0][0]:
            return k[0][1], k[0][2]
        for a, b in zip(k, k[1:]):
            if a[0] <= t <= b[0]:
                u = 0 if b[0] == a[0] else (t - a[0]) / (b[0] - a[0])
                if b[3] == "in":
                    u = u * u
                elif b[3]:
                    u = smooth(u)
                return a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u
        return k[-1][1], k[-1][2]

    def go(self, t0, t1, x, y, ease=True):
        px, py = self.pos(t0)
        last = self.keys[-1][0]
        assert t0 >= last - 1e-6, (t0, last)
        if t0 > last:
            self.keys.append((t0, px, py, False))
        self.keys.append((t1, x, y, ease))


class Sampled:
    """A dot whose position is a function of time."""

    def __init__(self, fn):
        self.fn = fn

    def pos(self, t):
        return self.fn(t)


class Ball:
    """A ball held by a dot or point, with timed passes (t0, t1, source, target)."""

    OFF = (1.9, -1.5)

    def __init__(self, holder):
        self.start = holder
        self.events = []

    def at(self, holder, pos):
        if isinstance(holder, tuple):
            return holder
        x, y = pos(holder)
        return x + self.OFF[0], y + self.OFF[1]

    def pass_to(self, t0, t1, src, dst):
        self.events.append((t0, t1, src, dst))
        self.events.sort(key=lambda e: e[0])

    def pos(self, t, pos):
        holder = self.start
        for t0, t1, src, dst in self.events:
            if t < t0:
                break
            if t < t1:
                u = (t - t0) / (t1 - t0)
                ax, ay = self.at(src, pos)
                bx, by = self.at(dst, pos)
                return ax + (bx - ax) * u, ay + (by - ay) * u
            holder = dst
        return self.at(holder, pos)


# ---------- court ----------
class View:
    def __init__(self, x0, x1, y0=-3, y1=53):
        self.x0, self.x1, self.y0, self.y1 = x0, x1, y0, y1
        self.w = round((x1 - x0) * PX)
        self.h = round((y1 - y0) * PX)

    def p(self, x, y):
        k = PX * SS
        return (x - self.x0) * k, (y - self.y0) * k

    def r(self, ft):
        return ft * PX * SS


FULL = View(-2, 96)
HALF = View(43, 96)


def draw_court(view):
    img = Image.new("RGB", (view.w * SS, view.h * SS), OOB)
    d = ImageDraw.Draw(img)
    lw = max(2, round(view.r(0.3)))

    def line(a, b):
        d.line([view.p(*a), view.p(*b)], fill=LINE, width=lw)

    def arc(cx, cy, rad, a0, a1):
        (px, py), r = view.p(cx, cy), view.r(rad)
        d.arc([px - r, py - r, px + r, py + r], a0, a1, fill=LINE, width=lw)

    d.rectangle([*view.p(0, 0), *view.p(94, 50)], fill=FLOOR)
    d.rectangle([*view.p(0, 0), *view.p(94, 50)], outline=LINE, width=lw)
    line((47, 0), (47, 50))
    arc(47, 25, 6, 0, 360)
    for sign in (1, -1):
        bx = 94 if sign == 1 else 0           # baseline
        hx = bx - sign * 5.25                 # hoop
        top, bot = (17, 33)
        d.rectangle([*view.p(min(bx, bx - sign * 19), top), *view.p(max(bx, bx - sign * 19), bot)],
                    outline=LINE, width=lw)
        arc(bx - sign * 19, 25, 6, 0, 360)
        arc(hx, 25, 4, 90 if sign == 1 else 270, 270 if sign == 1 else 90)
        th = math.degrees(math.asin(22 / 23.75))
        corner = hx - sign * math.sqrt(23.75 ** 2 - 22 ** 2)
        line((bx, 3), (corner, 3))
        line((bx, 47), (corner, 47))
        if sign == 1:
            arc(hx, 25, 23.75, 180 - th, 180 + th)
        else:
            arc(hx, 25, 23.75, -th, th)
        line((bx - sign * 4, 22), (bx - sign * 4, 28))
        px, py = view.p(hx, 25)
        r = view.r(0.75)
        d.ellipse([px - r, py - r, px + r, py + r], outline=RIM, width=lw)
    return img


def dot(draw, view, x, y, rad, fill, edge=None):
    px, py = view.p(x, y)
    r = view.r(rad)
    draw.ellipse([px - r, py - r, px + r, py + r], fill=fill, outline=edge,
                 width=max(1, round(view.r(0.2))) if edge else 0)


def render(view, players, balls, length, out, fade=0.0, hold=0.6, speed=1.0, loop=None):
    """players: dict name -> object with pos(t). balls: list of Ball. fade: seconds fading in and out."""
    court = draw_court(view)
    frames = []
    step = DT if speed == 1 else 0.05          # real seconds per frame
    if loop:
        # one exact period of a repeating motion: the frame after the last is the first again
        start, period = loop
        n = round(period / (step * speed))
        dt = period / n
        fade, hold = 0.0, 0.0
    else:
        start, dt = 0.0, step * speed
        n = int(length / dt) + 1
    for i in range(n):
        t = start + i * dt
        a = 1.0
        if fade:
            a = min(1.0, t / fade, (length - t) / fade)
            a = max(0.0, a)
        layer = court.copy()
        lay = Image.new("RGBA", layer.size, (0, 0, 0, 0))
        d = ImageDraw.Draw(lay)
        for pl in players.values():
            x, y = pl.pos(t)
            dot(d, view, x, y, PR, PLAYER + (255,))
        for b in balls:
            x, y = b.pos(t, lambda h: players[h].pos(t))
            dot(d, view, x, y, BR, BALL + (255,), BALL_EDGE + (255,))
        if a < 1.0:
            lay.putalpha(lay.getchannel("A").point(lambda v: int(v * a)))
        layer.paste(lay, (0, 0), lay)
        frames.append(layer.resize((view.w, view.h), Image.LANCZOS))
    # one shared palette keeps colors steady from frame to frame
    sample = frames[:: max(1, len(frames) // 16)]
    sheet = Image.new("RGB", (view.w, view.h * len(sample)))
    for k, f in enumerate(sample):
        sheet.paste(f, (0, k * view.h))
    # solid swatches make sure small dots keep their exact colors
    sw = Image.new("RGB", (view.w, view.h))
    ImageDraw.Draw(sw).rectangle([0, 0, view.w, view.h], fill=FLOOR)
    for k, c in enumerate([PLAYER, BALL, BALL_EDGE, LINE, OOB, RIM]):
        ImageDraw.Draw(sw).rectangle([k * 40, 0, k * 40 + 39, 39], fill=c)
    sheet = Image.new("RGB", (view.w, view.h * (len(sample) + 1)))
    sheet.paste(sw, (0, 0))
    for k, f in enumerate(sample):
        sheet.paste(f, (0, (k + 1) * view.h))
    pal = sheet.quantize(colors=128, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
    q = [f.quantize(palette=pal, dither=Image.Dither.NONE) for f in frames]
    delays = [round(step * 1000)] * len(q)
    delays[-1] += round(hold * 1000)
    q[0].save(out, save_all=True, append_images=q[1:], duration=delays, loop=0, optimize=True, disposal=1)


# ---------- weaves ----------
ID = lambda x, y: (x, y)
MIR = lambda x, y: (94 - x, y)
LEG = 8.0          # seconds for a weave that leaves the ball in the net
X0, XSTOP = 9.0, 80.0


def ramp(L, v, tau):
    """Distance travelled: accelerate from rest over tau, cruise at v, slow to rest at L."""
    ttot = L / v + tau

    def s(t):
        if t <= 0:
            return 0.0
        if t >= ttot:
            return L
        if t < tau:
            return v * t * t / (2 * tau)
        if t > ttot - tau:
            return L - v * (ttot - t) ** 2 / (2 * tau)
        return v * (t - tau / 2)
    return s


def lane_fn(lane_y, moves, tails, F, dist):
    """A weaver: forward along `dist`, switching lanes through `moves` (t0, t1, from_y, to_y, dip),
    then through `tails`, a list of (x, y, t0, t1) spots to ease to one after another."""
    def fn(t):
        x, y = X0 + dist(t), lane_y
        for t0, t1, y0, y1, dip in moves:
            if t >= t1:
                y = y1
            elif t >= t0:
                u = (t - t0) / (t1 - t0)
                y = y0 + (y1 - y0) * smooth(u)
                x -= dip * math.sin(math.pi * u)
                break
        cur = (x, y)
        for k, (tx, ty, t0, t1) in enumerate(tails or []):
            if t < t0:
                break
            u = smooth(min(1.0, (t - t0) / (t1 - t0)))
            sx, sy = cur if k == 0 else tails[k - 1][:2]
            cur = (sx + (tx - sx) * u, sy + (ty - sy) * u)
        return F(*cur)
    return fn


def add_path(m, fn, t0, t1, dt=0.05):
    """Append the motion fn(t - t0) over [t0, t1] to a Mover as short straight pieces."""
    n = max(1, math.ceil((t1 - t0) / dt))
    for k in range(1, n + 1):
        ta, tb = t0 + (k - 1) * (t1 - t0) / n, t0 + k * (t1 - t0) / n
        x, y = fn(tb - t0)
        m.go(ta, tb, x, y, False)


def weave_leg(P, ball, t0, order, lane_y, passes, F, gather=False, gap=1.3):
    """One weave down the court (F maps it onto the court). The player in the middle lane passes to
    the next lane in `passes` (+1 or -1) and runs behind to the far outside lane in that direction;
    the others shift in. The last receiver finishes with a layup. Starts from rest in the lanes.
    With `gather` the shooter takes the ball out of the net and steps into the middle lane while
    the others slow into the lanes at the far end, ready to weave back (a leg of 8.4 seconds);
    otherwise everyone rests at x=80 and the ball is left in the net (8.0 seconds)."""
    n = len(lane_y)
    mid = n // 2
    moves = {k: [] for k in order}
    cur = list(order)
    t = 0.5
    passer = None
    for k, d in enumerate(passes):
        ts = t + gap * k
        holder, recv = cur[mid], cur[mid + d]
        new = [p for p in cur if p != holder]
        new = new + [holder] if d > 0 else [holder] + new
        for lane, p in enumerate(new):
            old = cur.index(p)
            if old != lane:
                moves[p].append((ts, ts + 1.2, lane_y[old], lane_y[lane], 6.0 if p == holder else 0.0))
        ball.pass_to(t0 + ts, t0 + ts + 0.5, holder, recv)
        cur, passer = new, holder
    end = t + gap * (len(passes) - 1) + 1.0
    shooter = cur[mid]
    leg = 8.4 if gather else 8.0
    xstop = 85.0 if gather else XSTOP
    tau = 0.7 if gather else 0.9
    dist = ramp(xstop - X0, (xstop - X0) / (leg - tau), tau)
    for i, k in enumerate(order):
        tails = None
        if k == shooter:
            tails = [(87.5, 27, end, end + 0.9), (85, lane_y[mid], end + 1.0, end + 1.7)] if gather \
                else [(87.5, 27, end, end + 1.2)]
        add_path(P[k], lane_fn(lane_y[i], moves[k], tails, F, dist), t0, t0 + leg)
    if gather:
        ball.pass_to(t0 + end + 0.65, t0 + end + 1.0, shooter, F(*HOOP))
        ball.pass_to(t0 + end + 1.0, t0 + end + 1.35, F(*HOOP), shooter)
    else:
        ball.pass_to(t0 + end + 0.7, t0 + end + 1.1, shooter, F(*HOOP))
    return dict(order=cur, shooter=shooter, passer=passer, end=end, leg=leg)


def weave_cycle(lane_y, passes):
    """Weave down the court and back. Each leg ends with a layup, the shooter takes the ball out of
    the net and the group slows into the lanes at the far end and weaves back, so the end of the
    cycle leads straight into its start."""
    n = len(lane_y)
    mid = n // 2
    names = [chr(97 + i) for i in range(n)]
    P = {k: Mover(X0, lane_y[i]) for i, k in enumerate(names)}
    ball = Ball(names[mid])
    order, t = list(names), 0.0
    for F in (ID, MIR):
        info = weave_leg(P, ball, t, order, lane_y, passes, F, gather=True)
        order = info["order"]
        t += info["leg"]
    return FULL, P, [ball], t, 0.0, (0.0, t)


def three_weave():
    return weave_cycle([10, 25, 40], [1, -1, 1, -1, 1])


def five_weave():
    return weave_cycle([5, 15, 25, 35, 45], [1, -1, 1, -1, 1])


# ---------- 3 on 2, then 2 on 1 ----------
def attack_play(P, ball, t0, names, F, S, full=True, jog=False):
    """Three attackers (a2 has the ball) against two defenders at one end, then the two defenders
    go the other way 2 on 1 against the player who scored. F maps drill coordinates (attacking the
    right hoop) onto the court, so F can mirror the play. The attackers start from rest at the left
    end and the defenders are set at the right end. Returns the time the play ends."""
    a1, a2, a3, d1, d2 = names
    T = lambda t: t0 + t * S
    H = F(*HOOP)

    def go(n, ta, tb, x, y, ease=True):
        P[n].go(T(ta), T(tb), *F(x, y), ease)

    def run(n, x, y):
        # speed up from rest, then run to the spot
        x0, y0 = P[n].pos(T(0))
        ex, ey = F(x, y)
        f = 0.5 / (0.5 + 3.0)
        P[n].go(T(0), T(1.0), x0 + (ex - x0) * f, y0 + (ey - y0) * f, "in")
        P[n].go(T(1.0), T(4.0), ex, ey, False)

    run(a1, 60, 9)
    run(a2, 58, 25)
    run(a3, 60, 41)
    go(d1, 2.5, 4.0, 64, 25)
    go(d2, 2.5, 4.0, 81, 25)
    ball.pass_to(T(4.0), T(4.5), a2, a1)                 # pass to the wing, the defense shifts
    go(a1, 4.0, 5.6, 70, 11, False)
    go(a2, 4.0, 5.8, 74, 25, False)
    go(a3, 4.0, 5.8, 72, 41, False)
    go(d1, 4.0, 5.2, 69, 17)
    go(d2, 4.0, 5.2, 83, 22)
    ball.pass_to(T(5.4), T(5.9), a1, a2)                 # to the middle, the low defender steps up
    go(d2, 5.4, 6.4, 80, 26)
    go(d1, 5.4, 6.4, 72, 22)
    ball.pass_to(T(6.5), T(7.0), a2, a3)                 # swing to the open player, who finishes
    go(a1, 5.6, 8.4, 78, 3)
    go(a2, 5.8, 7.0, 78, 27, False)
    go(a3, 5.8, 7.0, 77, 40, False)
    go(a3, 7.0, 8.2, 87.5, 29)
    go(d2, 6.5, 8.2, 86, 33)
    go(d1, 6.4, 8.2, 80, 22)
    ball.pass_to(T(7.7), T(8.1), a3, H)
    ball.pass_to(T(8.1), T(8.6), H, d2)
    if not full:
        return T(9.8)
    # the two defenders break the other way, 2 on 1 against the player who just scored
    go(a2, 8.2, 10.0, 70, 47)
    go(a3, 8.4, 13.8, 19, 25, False)
    go(d2, 8.6, 13.8, 34, 34, False)
    go(d1, 8.4, 13.8, 34, 16, False)
    ball.pass_to(T(14.0), T(14.5), d2, d1)
    go(d2, 13.8, 15.0, 20, 36, False)
    go(d1, 13.8, 14.5, 22, 18, False)
    go(a3, 13.8, 14.5, 21, 24)
    go(d1, 14.5, 15.6, 6.8, 21.5)
    ball.pass_to(T(15.0), T(15.4), d1, F(5.25, 25))
    ball.pass_to(T(15.4), T(15.9), F(5.25, 25), F(6.5, 27.5))
    if jog:
        # the two who stayed out jog the sidelines to the end where the 2 on 1 finishes
        go(a1, 8.4, 17.2, 18, 4, False)
        go(a2, 10.0, 17.2, 22, 46, False)
    return T(17.2)


def three_on_two():
    """3 on 2 down the court, 2 on 1 back, then the three players at the end set up for the next
    3 on 2 while the two who stayed out step in as defenders."""
    P = {"a1": Mover(14, 8), "a2": Mover(14, 25), "a3": Mover(14, 42),
         "d1": Mover(70, 25), "d2": Mover(83, 25)}
    ball = Ball("a2")
    end = attack_play(P, ball, 0, ("a1", "a2", "a3", "d1", "d2"), ID, 1.15)
    # the three at the left end become the next attackers, the two at the right the next defenders
    left = sorted(P, key=lambda n: P[n].pos(end)[0])[:3]
    right = [n for n in P if n not in left]
    dur = 3.0
    for n, (x, y) in zip(sorted(left, key=lambda n: P[n].pos(end)[1]), [(14, 8), (14, 25), (14, 42)]):
        P[n].go(end, end + dur, x, y)
        if y == 25:
            holder = n
    for n, (x, y) in zip(sorted(right, key=lambda n: -P[n].pos(end)[0]), [(83, 25), (70, 25)]):
        P[n].go(end, end + dur, x, y)
    last = ball.events[-1][3]
    ball.pass_to(end + 0.2, end + 1.0, last, holder)
    return FULL, P, [ball], end + dur, 0.0, (0.0, end + dur)


def derived_cycle(full):
    """Five player weave, then the last passer and last shooter defend the other end against the
    other three. With `full`, the defenders then break back 2 on 1 against the scorer. Everyone then
    sets up for the next weave (from the opposite end when `full`) so the loop is continuous."""
    lane_y = [5, 15, 25, 35, 45]
    names = [chr(97 + i) for i in range(5)]
    P = {k: Mover(X0, lane_y[i]) for i, k in enumerate(names)}
    ball = Ball(names[2])
    order, t = list(names), 0.0
    S = 1.25
    for Fw in ((ID, MIR) if full else (ID,)):
        info = weave_leg(P, ball, t, order, lane_y, [1, -1, 1, -1, 1], Fw)
        tm = t + info["leg"]
        Fb = lambda x, y, Fw=Fw: Fw(94 - x, y)
        d1, d2 = info["shooter"], info["passer"]
        others = sorted((k for k in P if k not in (d1, d2)), key=lambda k: P[k].pos(tm)[1])
        a1, a2, a3 = others
        t0 = tm + 2.8
        # the middle attacker takes the ball out of the net, the wings spread, the defenders run back
        P[a2].go(tm, tm + 0.7, *Fw(86, 24))
        P[a2].go(tm + 0.7, t0, *Fb(14, 25))
        ball.pass_to(tm + 0.3, tm + 0.7, Fw(*HOOP), a2)
        P[a1].go(tm, t0, *Fb(14, 8))
        P[a3].go(tm, t0, *Fb(14, 42))
        P[d1].go(tm, t0 + 2.5 * S, *Fb(70, 25))
        P[d2].go(tm, t0 + 2.5 * S, *Fb(83, 25))
        tb = attack_play(P, ball, t0, (a1, a2, a3, d1, d2), Fb, S, full, jog=full)
        # everyone sets up in the lanes for the next weave
        Fn = MIR if (full and Fw is ID) else ID if full else Fw
        by_y = sorted(P, key=lambda k: P[k].pos(tb)[1])
        dur = 3.0
        for i, k in enumerate(by_y):
            P[k].go(tb, tb + dur, *Fn(X0, lane_y[i]))
        last = ball.events[-1][3]
        if last != by_y[2]:
            ball.pass_to(tb + 0.3, tb + 1.1, last, by_y[2])
        order, t = by_y, tb + dur
    return FULL, P, [ball], t, 0.0, (0.0, t)


# ---------- four corners ----------
def four_corners(n_balls, d):
    """Three players per line. The player at the front of a line passes to the front of the next
    line (d=+1 clockwise, -1 counter-clockwise), curves toward the opposite corner, takes the
    pass back, passes to the front of the opposite line and joins its back.
    Two balls start at opposite corners; four balls start at every corner."""
    cs = [(57, 11), (81, 11), (81, 39), (57, 39)]          # clockwise from the top left
    away = [(-1, -1), (1, -1), (1, 1), (-1, 1)]
    SP = 3.2

    def slot(c, i):
        return cs[c][0] + away[c][0] * SP * i, cs[c][1] + away[c][1] * SP * i

    lines = [[f"p{c}{i}" for i in range(3)] for c in range(4)]
    P = {n: Mover(*slot(c, i)) for c in range(4) for i, n in enumerate(lines[c])}
    active = [0, 2] if n_balls == 2 else [0, 1, 2, 3]
    ball_of = {lines[c][0]: Ball(lines[c][0]) for c in active}
    R, rnd = (3.4, 3.5) if n_balls == 2 else (2.7, 2.9)
    rounds = 3
    t = 0.3
    for _ in range(rounds):
        fronts = {c: lines[c][0] for c in active}
        remain = [[p for p in lines[c] if p not in fronts.values()] for c in range(4)]
        new = [list(r) for r in remain]
        plan = []
        for c in active:
            x, yc, dc = fronts[c], (c + d) % 4, (c + 2) % 4
            plan.append((c, x, remain[yc][0], remain[dc][0], yc, dc))
            new[dc].append(x)
        for c, x, y, dest, yc, dc in plan:
            sx, sy = slot(c, 0)
            ex, ey = slot(dc, 2)
            ux, uy = ex - sx, ey - sy
            norm = math.hypot(ux, uy)
            nx, ny = -uy / norm, ux / norm
            mx, my = (sx + ex) / 2, (sy + ey) / 2
            if nx * (cs[yc][0] - mx) + ny * (cs[yc][1] - my) < 0:
                nx, ny = -nx, -ny
            steps, t_run = 18, t + 0.5
            for k in range(1, steps + 1):
                u = k / steps
                off = 4.5 * math.sin(math.pi * u)
                P[x].go(t_run + R * (k - 1) / steps, t_run + R * u,
                        sx + ux * u + nx * off, sy + uy * u + ny * off, False)
            b = ball_of.pop(x)
            b.pass_to(t, t + 0.55, x, y)                                    # pass to the next line
            b.pass_to(t_run + 0.36 * R, t_run + 0.36 * R + 0.5, y, x)        # pass back to the cutter
            rx, ry = P[x].pos(t_run + 0.58 * R)                              # long pass to the opposite corner
            b.pass_to(t_run + 0.58 * R, t_run + 0.58 * R + 0.6,
                      (rx + Ball.OFF[0], ry + Ball.OFF[1]), dest)
            ball_of[dest] = b
        for c in range(4):                       # lines step forward after the cutters have moved
            for i, n in enumerate(new[c]):
                if n in fronts.values():
                    continue
                x, y = slot(c, i)
                cx, cy = P[n].pos(t + 0.5 + 0.3)
                if abs(cx - x) > 0.01 or abs(cy - y) > 0.01:
                    P[n].go(t + 0.5 + 0.3, t + 0.5 + 0.9, x, y)
        lines = new
        t += rnd
    return HALF, P, [b for b in ball_of.values()], t, 0.0, (rnd, rnd)


# ---------- layup lines ----------
HOOPX, HOOPY = HOOP


def line_slots(x, y, n=3, dx=-3.8):
    return [(x + dx * i, y) for i in range(n)]


def settle(P, lines, slots, t0, t1):
    """Step line members up into their slots, starting once each is free to move."""
    for name, members in lines.items():
        for i, n in enumerate(members):
            x, y = slots[name][i]
            cx, cy = P[n].pos(max(t0, P[n].keys[-1][0]))
            if abs(cx - x) > 0.01 or abs(cy - y) > 0.01:
                start = max(t0, P[n].keys[-1][0])
                P[n].go(start, max(t1, start + 0.5), x, y)


def layup(kind):
    """Shooter line on the bottom wing and rebound line on the top wing, two balls in the
    shooter line. Everyone curls to the outside after finishing or rebounding and jogs a sideline
    to the back of the opposite line, so the next player is never blocked. The rebounder
    passes to the second player in the shooter line because the front of the line is already
    starting their layup.
    kind: standard, corner (the pass goes through a corner player, the previous rebounder) or giveandgo."""
    S = line_slots(68, 40)
    R = line_slots(68, 10)
    slots = {"S": S, "R": R}
    P = {}
    lines = {"S": [], "R": []}
    for i, pt in enumerate(S):
        P[f"s{i}"] = Mover(*pt); lines["S"].append(f"s{i}")
    for i, pt in enumerate(R):
        P[f"r{i}"] = Mover(*pt); lines["R"].append(f"r{i}")
    corner = (88, 45)
    cp = None
    if kind == "corner":
        P["c0"] = Mover(*corner)
        cp = "c0"
    holds = {"s0": Ball("s0"), "s1": Ball("s1")}
    balls = list(holds.values())
    T = 2.4 if kind == "standard" else (3.0 if kind == "corner" else 2.8)
    for rep in range(5):
        t0 = rep * T
        s = lines["S"].pop(0)
        r = lines["R"].pop(0)
        b = holds.pop(s)
        target = lines["S"][1]
        at = lambda dt: t0 + dt
        if kind == "giveandgo":
            # give: pass to the rebounder on his way in; go: cut and take the pass back
            P[r].go(at(0), at(0.85), 76, 14, False)
            b.pass_to(at(0.15), at(0.7), s, r)
            P[s].go(at(0.25), at(1.15), 80, 31, False)
            P[r].go(at(0.85), at(2.0), 85.4, 21.8, False)
            b.pass_to(at(0.9), at(1.35), r, s)
            P[s].go(at(1.15), at(1.55), 87.3, 27.3, False)
            b.pass_to(at(1.5), at(1.85), s, HOOP)
            b.pass_to(at(1.85), at(2.2), HOOP, r)
            curl_s, r_after = at(1.55), at(2.2)
        else:
            P[s].go(at(0), at(0.75), 80, 31, False)
            P[s].go(at(0.75), at(1.15), 87.3, 27.3, False)
            b.pass_to(at(0.95), at(1.3), s, HOOP)
            P[r].go(at(0.4), at(1.4), 85.4, 21.8, False)
            b.pass_to(at(1.3), at(1.6), HOOP, r)
            curl_s, r_after = at(1.15), at(1.6)
        # the shooter curls out behind the basket and jogs the top sideline to the back of the rebound line
        P[s].go(curl_s, curl_s + 0.5, 91.8, 22)
        P[s].go(curl_s + 0.5, curl_s + 1.0, 91, 10)
        P[s].go(curl_s + 1.0, curl_s + 1.4, 85, 4)
        P[s].go(curl_s + 1.4, curl_s + 2.1, 70, 3)
        P[s].go(curl_s + 2.1, curl_s + 2.5, 59, 5)
        P[s].go(curl_s + 2.5, curl_s + 2.8, *R[2])
        # the rebounder curls toward the bottom sideline, passes to the second player in the shooter
        # line (through the corner player in the corner version), then jogs the sideline to its back
        P[r].go(r_after, r_after + 0.6, 89, 36)
        if kind == "corner":
            # the previous rebounder waits in the corner, takes the pass, passes it in and cycles to
            # the back of the shooter line; the new rebounder takes the corner
            b.pass_to(r_after + 0.4, r_after + 0.85, r, cp)
            b.pass_to(r_after + 1.2, r_after + 1.7, cp, target)
            P[cp].go(r_after + 1.7, r_after + 2.4, 78, 46.5)
            P[cp].go(r_after + 2.4, r_after + 3.0, 66, 46.5)
            P[cp].go(r_after + 3.0, r_after + 3.3, 59, 45)
            P[cp].go(r_after + 3.3, r_after + 3.6, *S[2])
            P[r].go(r_after + 1.9, r_after + 2.5, *corner)
            holds[target] = b
            lines["R"].append(s)
            lines["S"].append(cp)
            cp = r
        else:
            b.pass_to(r_after + 0.8, r_after + 1.3, r, target)
            P[r].go(r_after + 0.6, r_after + 1.2, 82, 45)
            P[r].go(r_after + 1.2, r_after + 2.0, 70, 46.5)
            P[r].go(r_after + 2.0, r_after + 2.4, 59, 45)
            P[r].go(r_after + 2.4, r_after + 2.7, *S[2])
            holds[target] = b
            lines["R"].append(s)
            lines["S"].append(r)
        settle(P, {"S": lines["S"][:2]}, slots, t0 + 0.3, t0 + 1.2)
        settle(P, {"R": lines["R"][:2]}, slots, t0 + 0.6, t0 + 1.5)
    length = max(m.keys[-1][0] for m in P.values()) + 0.2
    return HALF, P, balls, length, 0.0, (2 * T, T)


def min_gap(P, length):
    """Closest any two players come, and when (for checking the choreography)."""
    best = (99, 0, None)
    names = list(P)
    t = 0.0
    while t < length:
        pts = {n: P[n].pos(t) for n in names}
        for i, a in enumerate(names):
            for c in names[i + 1:]:
                d = math.hypot(pts[a][0] - pts[c][0], pts[a][1] - pts[c][1])
                if d < best[0]:
                    best = (d, t, (a, c))
        t += 0.05
    return best


DRILLS = {
    "three-player-weave": three_weave,
    "five-player-weave": five_weave,
    "three-on-two-two-on-one": three_on_two,
    "four-corners-two-balls-clockwise": lambda: four_corners(2, 1),
    "four-corners-two-balls-counter-clockwise": lambda: four_corners(2, -1),
    "four-corners-four-balls-clockwise": lambda: four_corners(4, 1),
    "four-corners-four-balls-counter-clockwise": lambda: four_corners(4, -1),
    "layup-lines": lambda: layup("standard"),
    "layup-lines-corner-pass": lambda: layup("corner"),
    "layup-lines-give-and-go": lambda: layup("giveandgo"),
    "five-player-weave-three-on-two": lambda: derived_cycle(False),
    "five-player-weave-three-on-two-two-on-one": lambda: derived_cycle(True),
}

# the derived drills repeat pieces already shown at full length, so they play faster
SPEEDS = {"five-player-weave-three-on-two": 3.0, "five-player-weave-three-on-two-two-on-one": 3.0}

def loop_error(players, balls, start, period):
    """How far the picture at start + period is from the picture at start (ignoring which dot is
    which): the largest distance from a dot at start to the nearest dot a period later."""
    def snap(t):
        pts = [p.pos(t) for p in players.values()]
        pts += [b.pos(t, lambda h: players[h].pos(t)) for b in balls]
        return pts
    worst = 0.0
    for dt in (0.0, 0.1):
        a, b = snap(start + dt), snap(start + period + dt)
        for p in a:
            worst = max(worst, min(math.hypot(p[0] - q[0], p[1] - q[1]) for q in b))
    return worst


if __name__ == "__main__":
    out = sys.argv[1]
    names = sys.argv[2:] or list(DRILLS)
    for name in names:
        view, players, balls, length, fade, loop = DRILLS[name]()
        err = loop_error(players, balls, *loop)
        render(view, players, balls, length, f"{out}/{name}.gif", fade=fade, speed=SPEEDS.get(name, 1.0), loop=loop)
        print(name, "done, loop mismatch %.2f ft" % err)
