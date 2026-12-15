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


def render(view, players, balls, length, out, fade=0.0, hold=0.6):
    """players: dict name -> object with pos(t). balls: list of Ball. fade: seconds fading in and out."""
    court = draw_court(view)
    frames = []
    n = int(length / DT) + 1
    for i in range(n):
        t = i * DT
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
    delays = [round(DT * 1000)] * len(q)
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


def three_weave():
    ys = {"L": 10, "M": 25, "R": 40}
    x0, speed, stop = 9.0, 9.0, 80.0
    names = ["a", "b", "c"]
    lane = {"L": "a", "M": "b", "R": "c"}          # lane -> player
    moves = {n: [] for n in names}
    ball = Ball("b")
    t = 0.5
    last = None
    for k, side in enumerate(["R", "L", "R", "L", "R"]):
        t0 = t + 1.3 * k
        passer, recv = lane["M"], lane[side]
        moves[passer].append((t0, t0 + 1.0, ys["M"], ys[side], 4.5))
        moves[recv].append((t0, t0 + 1.0, ys[side], ys["M"], 0))
        ball.pass_to(t0, t0 + 0.5, passer, recv)
        lane["M"], lane[side] = recv, passer
        last = (t0 + 1.0, recv)
    shooter = last[1]
    end = last[0]
    players = {}
    for n, y in zip(names, [10, 25, 40]):
        tail = None
        if n == shooter:
            tail = (87.5, 27, end, end + 1.2)
        players[n] = lane_player(x0, y, moves[n], speed, stop, tail)
    ball.pass_to(end + 0.7, end + 1.1, shooter, HOOP)
    ball.pass_to(end + 1.1, end + 1.6, HOOP, (87.5, 23.5))
    return FULL, players, [ball], end + 2.2, 0.5


def five_weave():
    lane_y = [6, 15.5, 25, 34.5, 44]
    x0, speed, stop = 9.0, 9.5, 74.0
    names = ["a", "b", "c", "d", "e"]
    order = list(names)            # order[i] is the player in lane i
    moves = {n: [] for n in names}
    ball = Ball("a")
    t = 0.4
    for cycle in range(3):
        for i in range(4):
            passer, recv = order[i], order[i + 1]
            t0 = t + 0.45 * i
            moves[passer].append((t0, t0 + 0.75, lane_y[i], lane_y[i + 1], 3.0))
            ball.pass_to(t0, t0 + 0.5, passer, recv)
        t_end = t + 0.45 * 3 + 0.5
        runner = order[4]
        if cycle < 2:
            moves[runner].append((t_end, t_end + 1.3, lane_y[4], lane_y[0], 5.0))
            order = [runner] + order[:4]
            t = t_end + 0.35
        else:
            final, t_fin = runner, t_end
    players = {}
    for n in names:
        tail = None
        if n == final:
            tail = (87.5, 28, t_fin, t_fin + 1.8)
        players[n] = lane_player(x0, lane_y[names.index(n)], moves[n], speed, stop, tail)
    ball.pass_to(t_fin + 1.3, t_fin + 1.7, final, HOOP)
    ball.pass_to(t_fin + 1.7, t_fin + 2.2, HOOP, (87.5, 23.5))
    return FULL, players, [ball], t_fin + 2.8, 0.5


# ---------- 3 on 2, then 2 on 1 ----------
def three_on_two():
    P = {
        "a1": Mover(14, 8), "a2": Mover(14, 25), "a3": Mover(14, 42),
        "d1": Mover(70, 25), "d2": Mover(83, 25),
    }
    ball = Ball("a2")
    S = 1.15
    T = lambda t: t * S
    P["a1"].go(T(0), T(4.0), 60, 9, False)
    P["a2"].go(T(0), T(4.0), 58, 25, False)
    P["a3"].go(T(0), T(4.0), 60, 41, False)
    P["d1"].go(T(2.5), T(4.0), 64, 25)
    P["d2"].go(T(2.5), T(4.0), 81, 25)
    # a2 passes to a1 on the wing, the defense shifts
    ball.pass_to(T(4.0), T(4.5), "a2", "a1")
    P["a1"].go(T(4.0), T(5.6), 70, 11, False)
    P["a2"].go(T(4.0), T(5.8), 74, 25, False)
    P["a3"].go(T(4.0), T(5.8), 72, 41, False)
    P["d1"].go(T(4.0), T(5.2), 69, 17)
    P["d2"].go(T(4.0), T(5.2), 83, 22)
    # a1 hits a2 in the middle, the low defender steps up
    ball.pass_to(T(5.4), T(5.9), "a1", "a2")
    P["d2"].go(T(5.4), T(6.4), 80, 26)
    P["d1"].go(T(5.4), T(6.4), 72, 22)
    # a2 swings to the open a3, who finishes
    ball.pass_to(T(6.5), T(7.0), "a2", "a3")
    P["a1"].go(T(5.6), T(8.4), 78, 3)
    P["a2"].go(T(5.8), T(7.0), 78, 27, False)
    P["a3"].go(T(5.8), T(7.0), 77, 40, False)
    P["a3"].go(T(7.0), T(8.2), 87.5, 29, True)
    P["d2"].go(T(6.5), T(8.2), 86, 33)
    P["d1"].go(T(6.4), T(8.2), 80, 22)
    ball.pass_to(T(7.7), T(8.1), "a3", HOOP)
    ball.pass_to(T(8.1), T(8.6), HOOP, "d2")
    P["a3"].go(T(8.2), T(10.0), 84, 47)
    # the two defenders now go the other way, 2 on 1 against a2
    P["a2"].go(T(7.0), T(8.0), 76, 25, True)
    P["a2"].go(T(8.4), T(13.5), 19, 25)
    P["d2"].go(T(8.6), T(13.8), 34, 34, False)
    P["d1"].go(T(8.4), T(13.8), 34, 16, False)
    ball.pass_to(T(14.0), T(14.5), "d2", "d1")
    P["d2"].go(T(13.8), T(15.0), 20, 36, False)
    P["d1"].go(T(13.8), T(14.5), 22, 18, False)
    P["a2"].go(T(13.5), T(14.5), 21, 24, True)
    P["d1"].go(T(14.5), T(15.6), 6.8, 21.5, True)
    ball.pass_to(T(15.0), T(15.4), "d1", (5.25, 25))
    ball.pass_to(T(15.4), T(15.9), (5.25, 25), (6.5, 27.5))
    return FULL, P, [ball], T(17.2), 0.5


# ---------- four corners ----------
def four_corners(balls_n):
    cs = [(58, 12), (80, 12), (80, 38), (58, 38)]          # clockwise
    away = [(-1, -1), (1, -1), (1, 1), (-1, 1)]
    SL = 3.6

    def slot(c, i):
        return cs[c][0] + away[c][0] * SL * i * 0.7, cs[c][1] + away[c][1] * SL * i

    lines = [[f"p{c}{i}" for i in range(2)] for c in range(4)]
    P = {}
    for c in range(4):
        for i, n in enumerate(lines[c]):
            P[n] = Mover(*slot(c, i))
    holders = {c: lines[c][0] for c in range(4)} if balls_n == 4 else {0: lines[0][0], 2: lines[2][0]}
    balls = {}
    for c, h in holders.items():
        balls[c] = Ball(h)
    t = 0.6
    RUN, PASS, RND = 1.0, 0.5, 1.5
    rounds = 4 if balls_n == 4 else 4
    for r in range(rounds):
        active = list(range(4)) if balls_n == 4 else ([0, 2] if r % 2 == 0 else [1, 3])
        leaving = {c: lines[c][0] for c in active}
        remain = [[n for n in lines[c] if n not in leaving.values()] for c in range(4)]
        new = [list(x) for x in remain]
        for c in active:
            n = leaving[c]
            tgt = (c + 1) % 4
            recv = remain[tgt][0]
            balls[c].pass_to(t, t + PASS, n, recv)
            new[tgt].append(n)
        for c in range(4):
            for i, n in enumerate(new[c]):
                x, y = slot(c, i)
                cx, cy = P[n].pos(t)
                if abs(cx - x) > 0.01 or abs(cy - y) > 0.01:
                    P[n].go(t, t + RUN, x, y)
        # balls follow their receivers
        newballs = {}
        for c in active:
            newballs[(c + 1) % 4] = balls[c]
        for c, b in balls.items():
            if c not in active:
                newballs[c] = b
        balls = newballs
        lines = new
        t += RND
    return HALF, P, list(balls.values()), t + 0.2, 0.0


# ---------- layup lines ----------
HOOPX, HOOPY = HOOP


def line_slots(x, y, n=3, dx=-3.8):
    return [(x + dx * i, y) for i in range(n)]


def make_lines(spec):
    P = {}
    for name, slots in spec.items():
        for i, s in enumerate(slots):
            P[f"{name}{i}"] = Mover(*s)
    return P


def settle(P, lines, slots, t0, t1):
    for name, members in lines.items():
        for i, n in enumerate(members):
            x, y = slots[name][i]
            cx, cy = P[n].pos(t0)
            if abs(cx - x) > 0.01 or abs(cy - y) > 0.01:
                P[n].go(t0, t1, x, y)


def layup_run(kind):
    S = line_slots(68, 40)
    R = line_slots(68, 10)
    slots = {"S": S, "R": R}
    P = {}
    lines = {"S": [], "R": []}
    for i, s in enumerate(S):
        P[f"s{i}"] = Mover(*s); lines["S"].append(f"s{i}")
    for i, s in enumerate(R):
        P[f"r{i}"] = Mover(*s); lines["R"].append(f"r{i}")
    corner = (86, 45)
    if kind == "corner":
        P["c0"] = Mover(*corner)
        cplayer = "c0"
    ball = Ball(lines["S"][0])
    T = 5.0 if kind == "corner" else 4.4
    reps = 2
    for rep in range(reps):
        t0 = rep * T
        s = lines["S"].pop(0)
        r = lines["R"].pop(0)
        s2 = lines["S"][0]
        # shooter dribbles in and lays it up
        P[s].go(t0, t0 + 1.0, 80, 31, False)
        P[s].go(t0 + 1.0, t0 + 1.5, 87.3, 27.3, False)
        ball.pass_to(t0 + 1.3, t0 + 1.65, s, HOOP)
        P[s].go(t0 + 1.5, t0 + 3.6, R[-1][0], R[-1][1], True)
        # rebounder gets the ball
        P[r].go(t0 + 0.8, t0 + 1.9, 85.4, 21.8, True)
        ball.pass_to(t0 + 1.65, t0 + 2.0, HOOP, r)
        lines["R"].append(s)
        if kind == "standard":
            ball.pass_to(t0 + 2.3, t0 + 2.8, r, s2)
            P[r].go(t0 + 2.8, t0 + 4.3, S[-1][0], S[-1][1], True)
            lines["S"].append(r)
        else:
            c = cplayer
            ball.pass_to(t0 + 2.2, t0 + 2.6, r, c)
            ball.pass_to(t0 + 2.9, t0 + 3.4, c, s2)
            P[c].go(t0 + 3.4, t0 + 4.9, S[-1][0], S[-1][1], True)
            P[r].go(t0 + 2.6, t0 + 4.4, corner[0], corner[1], True)
            lines["S"].append(c)
            cplayer = r
        settle(P, {"S": lines["S"][:2], "R": lines["R"][:2]}, slots, t0 + 1.6, t0 + 2.4)
    length = reps * T
    return HALF, P, [ball], length, 0.0


def give_and_go():
    S = line_slots(70, 25)
    slots = {"S": S}
    W = (76, 40)
    P = {}
    lines = {"S": []}
    for i, s in enumerate(S):
        P[f"s{i}"] = Mover(*s); lines["S"].append(f"s{i}")
    P["w0"] = Mover(*W)
    wp = "w0"
    ball = Ball(lines["S"][0])
    T, reps = 4.9, 2
    for rep in range(reps):
        t0 = rep * T
        s = lines["S"].pop(0)
        s2 = lines["S"][0]
        # give: pass to the wing
        ball.pass_to(t0 + 0.2, t0 + 0.65, s, wp)
        # go: cut to the basket, take the return pass and finish
        P[s].go(t0 + 0.5, t0 + 1.35, 80, 27, False)
        ball.pass_to(t0 + 0.9, t0 + 1.35, wp, s)
        P[s].go(t0 + 1.35, t0 + 1.95, 87.4, 26.8, False)
        ball.pass_to(t0 + 1.6, t0 + 1.95, s, HOOP)
        # the passer follows the play to rebound
        P[wp].go(t0 + 1.0, t0 + 2.4, 85.6, 22, True)
        ball.pass_to(t0 + 1.95, t0 + 2.4, HOOP, wp)
        P[s].go(t0 + 1.95, t0 + 3.5, W[0], W[1], True)
        ball.pass_to(t0 + 2.7, t0 + 3.2, wp, s2)
        P[wp].go(t0 + 3.2, t0 + 4.7, S[-1][0], S[-1][1], True)
        lines["S"].append(wp)
        settle(P, {"S": lines["S"][:2]}, slots, t0 + 1.5, t0 + 2.5)
        wp = s
    return HALF, P, [ball], reps * T, 0.0


DRILLS = {
    "three-player-weave": three_weave,
    "five-player-weave": five_weave,
    "three-on-two-two-on-one": three_on_two,
    "four-corners-two-balls": lambda: four_corners(2),
    "four-corners-four-balls": lambda: four_corners(4),
    "layup-lines": lambda: layup_run("standard"),
    "layup-lines-corner-pass": lambda: layup_run("corner"),
    "layup-lines-give-and-go": give_and_go,
}

if __name__ == "__main__":
    out = sys.argv[1]
    names = sys.argv[2:] or list(DRILLS)
    for name in names:
        view, players, balls, length, fade = DRILLS[name]()
        render(view, players, balls, length, f"{out}/{name}.gif", fade=fade)
        print(name, "done")
