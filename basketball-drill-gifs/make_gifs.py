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
                if b[3]:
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


def render(view, players, balls, length, out, fade=0.0, hold=0.6, speed=1.0):
    """players: dict name -> object with pos(t). balls: list of Ball. fade: seconds fading in and out."""
    court = draw_court(view)
    frames = []
    step = DT if speed == 1 else 0.05          # real seconds per frame
    n = int(length / (step * speed)) + 1
    for i in range(n):
        t = i * step * speed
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
def lane_player(x0, lane_y, moves, speed, stop_at, tail=None):
    """Forward at `speed`, switching lanes through `moves`: (t0, t1, from_y, to_y, dip)."""
    def fn(t):
        x = min(x0 + speed * t, stop_at)
        y = lane_y
        for t0, t1, y0, y1, dip in moves:
            if t >= t1:
                y = y1
            elif t >= t0:
                u = (t - t0) / (t1 - t0)
                y = y0 + (y1 - y0) * smooth(u)
                x -= dip * math.sin(math.pi * u)
                break
        if tail and t >= tail[0]:
            tx, ty, t0, t1 = tail
            u = min(1, (t - t0) / (t1 - t0))
            u = smooth(max(0, u))
            return x + (tx - x) * u, y + (ty - y) * u
        return x, y
    return Sampled(fn)


def weave_build(lane_y, passes, speed=9.0, stop=80.0, gap=1.3, finish_ball=True):
    """Weave down the court. The player in the middle lane passes to the next lane in
    `passes` (+1 right, -1 left) and runs behind to the far outside lane in that direction;
    everyone else shifts inward. The last receiver finishes with a layup."""
    n = len(lane_y)
    mid = n // 2
    names = [chr(97 + i) for i in range(n)]
    order = list(names)
    moves = {k: [] for k in names}
    ball = Ball(order[mid])
    t = 0.5
    passer = None
    for k, d in enumerate(passes):
        t0 = t + gap * k
        holder, recv = order[mid], order[mid + d]
        new = [p for p in order if p != holder]
        new = new + [holder] if d > 0 else [holder] + new
        for lane, p in enumerate(new):
            old = order.index(p)
            if old != lane:
                dip = 4.5 if p == holder else 0
                moves[p].append((t0, t0 + 1.0, lane_y[old], lane_y[lane], dip))
        ball.pass_to(t0, t0 + 0.5, holder, recv)
        order = new
        passer = holder
    end = t + gap * (len(passes) - 1) + 1.0
    shooter = order[mid]
    players = {}
    for i, k in enumerate(names):
        tail = (87.5, 27, end, end + 1.2) if k == shooter else None
        players[k] = lane_player(9.0, lane_y[i], moves[k], speed, stop, tail)
    ball.pass_to(end + 0.7, end + 1.1, shooter, HOOP)
    if finish_ball:
        ball.pass_to(end + 1.1, end + 1.6, HOOP, (87.5, 23.5))
    return dict(players=players, ball=ball, end=end, shooter=shooter, passer=passer)


def weave(lane_y, passes):
    w = weave_build(lane_y, passes)
    return FULL, w["players"], [w["ball"]], w["end"] + 2.2, 0.5


def three_weave():
    return weave([10, 25, 40], [1, -1, 1, -1, 1])


def five_weave():
    return weave([5, 15, 25, 35, 45], [1, -1, 1, -1, 1])


# ---------- 3 on 2, then 2 on 1 ----------
def to_mover(fn_player, t_end):
    x, y = fn_player.pos(0)
    m = Mover(x, y)
    n = int(t_end / DT)
    for k in range(1, n + 1):
        x, y = fn_player.pos(k * DT)
        m.keys.append((k * DT, x, y, False))
    return m


def attack_play(P, ball, t0, names, F, S, full=True):
    """Three attackers (a2 has the ball) against two defenders at one end, then the two defenders
    go the other way 2 on 1 against the player who scored. F maps drill coordinates (attacking the
    right hoop) onto the court, so F can mirror the play. Returns the time the play ends."""
    a1, a2, a3, d1, d2 = names
    T = lambda t: t0 + t * S
    H = F(*HOOP)

    def go(n, ta, tb, x, y, ease=True):
        P[n].go(T(ta), T(tb), *F(x, y), ease)

    go(a1, 0, 4.0, 60, 9, False)
    go(a2, 0, 4.0, 58, 25, False)
    go(a3, 0, 4.0, 60, 41, False)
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
    return T(17.2)


def three_on_two():
    P = {
        "a1": Mover(14, 8), "a2": Mover(14, 25), "a3": Mover(14, 42),
        "d1": Mover(70, 25), "d2": Mover(83, 25),
    }
    ball = Ball("a2")
    end = attack_play(P, ball, 0, ("a1", "a2", "a3", "d1", "d2"), lambda x, y: (x, y), 1.15)
    return FULL, P, [ball], end, 0.5


def weave_into_break(full):
    """Five player weave, then the last passer and last shooter defend the other end against
    the other three players. With `full`, the defenders then break back 2 on 1 against the scorer."""
    w = weave_build([5, 15, 25, 35, 45], [1, -1, 1, -1, 1], finish_ball=False)
    end = w["end"]
    tm = end + 1.2
    P = {k: to_mover(v, tm) for k, v in w["players"].items()}
    ball = w["ball"]
    others = sorted((k for k in P if k not in (w["shooter"], w["passer"])), key=lambda k: P[k].pos(tm)[1])
    a1, a2, a3 = others
    d1, d2 = w["shooter"], w["passer"]
    F = lambda x, y: (94 - x, y)
    S = 1.25
    t0 = end + 4.0
    # the middle attacker takes the ball out of the net, the wings spread, the defenders run back
    P[a2].go(tm, end + 1.9, 86, 24)
    P[a2].go(end + 1.9, t0, *F(14, 25))
    ball.pass_to(end + 1.5, end + 1.9, HOOP, a2)
    P[a1].go(tm, t0, *F(14, 8))
    P[a3].go(tm, t0, *F(14, 42))
    P[d1].go(tm, t0 + 2.5 * S, *F(70, 25), False)
    P[d2].go(tm, t0 + 2.5 * S, *F(83, 25), False)
    done = attack_play(P, ball, t0, (a1, a2, a3, d1, d2), F, S, full)
    return FULL, P, [ball], done, 0.5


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
    R, rounds = (3.4, 2) if n_balls == 2 else (2.7, 3)
    rnd = 0.5 + R + 0.1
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
    return HALF, P, [b for b in ball_of.values()], t, 0.0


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
    for rep in range(3):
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
    return HALF, P, balls, length, 0.0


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
    "five-player-weave-three-on-two": lambda: weave_into_break(False),
    "five-player-weave-three-on-two-two-on-one": lambda: weave_into_break(True),
}

# the derived drills repeat pieces already shown at full length, so they play faster
SPEEDS = {"five-player-weave-three-on-two": 3.0, "five-player-weave-three-on-two-two-on-one": 3.0}

if __name__ == "__main__":
    out = sys.argv[1]
    names = sys.argv[2:] or list(DRILLS)
    for name in names:
        view, players, balls, length, fade = DRILLS[name]()
        render(view, players, balls, length, f"{out}/{name}.gif", fade=fade * SPEEDS.get(name, 1.0), speed=SPEEDS.get(name, 1.0))
        print(name, "done")
