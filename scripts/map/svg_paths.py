"""地図の SVG パスを相対座標にする（無損失。0.1 単位の格子上の整数差分で計算する）。"""
import re

_NUMBER = r"-?\d+(?:\.\d)?"
_POINT = rf"{_NUMBER} {_NUMBER}"
_SUBPATH = re.compile(rf"M({_POINT}(?:L{_POINT})+)(Z?)")
_PATH = re.compile(rf"(?:M{_POINT}(?:L{_POINT})+Z?)*")


def _tenths(text):
    whole, _, fraction = text.lstrip("-").partition(".")
    value = int(whole) * 10 + int(fraction or 0)
    return -value if text.startswith("-") else value


def _number(tenths):
    whole, fraction = divmod(abs(tenths), 10)
    text = str(whole) if not fraction else f"{whole or ''}.{fraction}"
    return f"-{text}" if tenths < 0 else text


def _join(values):
    """空白1つで区切る。負数の前では省く。"""
    text = "".join(value if value.startswith("-") else f" {value}" for value in map(_number, values))
    return text.removeprefix(" ")


def relative(path):
    """`M…L…[Z]` の連なりを `M<x> <y>l<dx> <dy>…[z]` にする。それ以外の入力は ValueError。"""
    if not _PATH.fullmatch(path):
        raise ValueError(f"Unsupported SVG path: {path[:80]!r}")
    result = []
    for body, close in _SUBPATH.findall(path):
        points = [tuple(map(_tenths, point.split(" "))) for point in body.split("L")]
        steps = [b - a for start, end in zip(points, points[1:]) for a, b in zip(start, end)]
        result.append(f"M{_join(points[0])}l{_join(steps)}{'z' if close else ''}")
    return "".join(result)
