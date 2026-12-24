#!/usr/bin/env python3
"""Человекочитаемые alt для формул-картинок (класс tex).

Исходники с sdamgia/reshu хранят в alt смесь LaTeX и русской речи
MathJax: «\\ChemFormH_2SO_4», «левая круглая скобка», «\\reactrarrow0pt1 cm».
Скринридеры читают это как мусор. Здесь alt приводится к обычному тексту:
«H₂SO₄», «(», «стрелка вправо» и т. п. Функция вызывается при сборке
assets/data, поэтому исходные content/*.json остаются как есть.
"""
import html
import re

SUB_DICT = {
    "0": "₀", "1": "₁", "2": "₂", "3": "₃", "4": "₄",
    "5": "₅", "6": "₆", "7": "₇", "8": "₈", "9": "₉",
    "+": "₊", "-": "₋", "−": "₋", "=": "₌", "(": "₍", ")": "₎",
    "a": "ₐ", "e": "ₑ", "h": "ₕ", "i": "ᵢ", "j": "ⱼ", "k": "ₖ",
    "l": "ₗ", "m": "ₘ", "n": "ₙ", "o": "ₒ", "p": "ₚ", "r": "ᵣ",
    "s": "ₛ", "t": "ₜ", "u": "ᵤ", "v": "ᵥ", "x": "ₓ",
}
SUP_DICT = {
    "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴",
    "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹",
    "+": "⁺", "-": "⁻", "−": "⁻", "=": "⁼", "(": "⁽", ")": "⁾",
    "a": "ᵃ", "b": "ᵇ", "c": "ᶜ", "d": "ᵈ", "e": "ᵉ", "f": "ᶠ",
    "g": "ᵍ", "h": "ʰ", "i": "ⁱ", "j": "ʲ", "k": "ᵏ", "l": "ˡ",
    "m": "ᵐ", "n": "ⁿ", "o": "ᵒ", "p": "ᵖ", "r": "ʳ", "s": "ˢ",
    "t": "ᵗ", "u": "ᵘ", "v": "ᵛ", "w": "ʷ", "x": "ˣ", "y": "ʸ", "z": "ᶻ",
}

IMG_RE = re.compile(r"<img\b[^>]*>", re.I)
TEX_CLASS_RE = re.compile(r'\bclass="[^"]*\btex\b', re.I)
ALT_RE = re.compile(r'\balt="([^"]*)"', re.I)

# Сложные структурные формулы (бензольные кольца, полимеры, координаты
# \put) не восстановить в текст надёжно: даём общее понятное описание.
STRUCT_RE = re.compile(
    r"\\(?:put|bzdr|tetrahedral|leftpolymer|rightpolymer|polymer|sbond|"
    r"dbond|sixheter|fiveheter|pentamethylene|tetramethylene|trimethylene|"
    r"hexamethylene|rtrigonal|dtrigonal)"
)

GREEK = {
    "alpha": "альфа", "beta": "бета", "gamma": "гамма", "delta": "дельта",
    "epsilon": "эпсилон", "varepsilon": "эпсилон", "zeta": "дзета",
    "eta": "эта", "theta": "тета", "iota": "йота", "kappa": "каппа",
    "lambda": "лямбда", "mu": "мю", "nu": "ню", "xi": "кси",
    "omicron": "омикрон", "pi": "пи", "Pi": "пи", "rho": "ро",
    "sigma": "сигма", "Sigma": "сигма", "tau": "тау",
    "upsilon": "ипсилон", "phi": "фи", "varphi": "фи", "Phi": "фи",
    "chi": "хи", "psi": "пси", "omega": "омега", "Omega": "омега",
    "Gamma": "гамма", "Delta": "дельта", "Theta": "тета",
    "Lambda": "лямбда", "Xi": "кси", "Psi": "пси",
    "Alpha": "альфа", "Beta": "бета",
}

COMMANDS = {
    **GREEK,
    "cdot": "умножить на", "times": "умножить на", "div": "разделить на",
    "pm": "плюс-минус", "mp": "минус-плюс",
    "le": "меньше или равно", "leq": "меньше или равно",
    "leqslant": "меньше или равно",
    "ge": "больше или равно", "geq": "больше или равно",
    "geqslant": "больше или равно",
    "ne": "не равно", "neq": "не равно",
    "approx": "приблизительно равно", "equiv": "тождественно равно",
    "sim": "подобно",
    "cup": "объединение", "cap": "пересечение",
    "infty": "бесконечность", "partial": "частная производная",
    "sum": "сумма", "prod": "произведение", "int": "интеграл",
    "to": "стрелка вправо", "rightarrow": "стрелка вправо",
    "longrightarrow": "стрелка вправо",
    "leftarrow": "стрелка влево", "longleftarrow": "стрелка влево",
    "leftrightarrow": "стрелка влево-вправо",
    "rightleftharpoons": "стрелка равновесия",
    "uparrow": "стрелка вверх", "downarrow": "стрелка вниз",
    "nearrow": "стрелка вверх-вправо", "searrow": "стрелка вниз-вправо",
    "langle": "(", "rangle": ")",
    "left": "", "right": "", "rm": "", "it": "", "scriptsize": "",
    "displaystyle": "", "textstyle": "",
    "text": "", "textbf": "", "mathrm": "", "mathbf": "", "mathit": "",
    "mathcal": "", "mathbb": "", "operatorname": "",
    "limits": "", "nolimits": "", "quad": "", "qquad": "",
    "frac": "дробь ", "dfrac": "дробь ", "tfrac": "дробь ",
    "sqrt": "корень из ",
    "abs": "модуль", "angle": "угол", "triangle": "треугольник",
    "prime": "штрих", "circ": "градусов",
    "lg": "десятичный логарифм", "log": "логарифм",
    "ln": "натуральный логарифм",
    "max": "максимум", "min": "минимум",
    "ctg": "котангенс", "tan": "тангенс", "sin": "синус", "cos": "косинус",
    "tg": "тангенс", "arcctg": "арккотангенс", "arcsin": "арксинус",
    "arccos": "арккосинус", "arctg": "арктангенс",
}

REACT_ARROWS = {
    "reactrarrow": "стрелка вправо",
    "reactlarrow": "стрелка влево",
    "reactnearrow": "стрелка вверх-вправо",
    "reactsearrow": "стрелка вниз-вправо",
    "reactdarrow": "стрелка вниз",
}

# Размерные аргументы \reactrarrow0pt1 cm после стрелки не нужны в тексте.
REACT_ARROW_RE = re.compile(
    r"\\%(name)s\s*(?:[0-9.,]+\s*(?:pt|cm|mm|em|ex)\s*){0,3}"
)
CMDS_RE = re.compile(r"\\([A-Za-zА-Яа-я]+)")
NONLETTER_CMD_RE = re.compile(r"\\([^A-Za-zА-Яа-я])")


def _convert_subscripts(text):
    def repl(match):
        token = match.group(1) if match.group(1) is not None else match.group(2)
        if token and all(ch in SUB_DICT for ch in token):
            return "".join(SUB_DICT[ch] for ch in token)
        return (" " + token) if token else " "

    text = re.sub(r"_\{([^{}]*)\}|_([0-9a-zа-яё]+)", repl, text)
    text = re.sub(r"_([A-ZА-ЯЁ])", r" \1", text)
    return text.replace("_", " ")


def _convert_superscripts(text):
    def repl(match):
        token = match.group(1) if match.group(1) is not None else match.group(2)
        if token and all(ch in SUP_DICT for ch in token):
            return "".join(SUP_DICT[ch] for ch in token)
        return " в степени " + (token or "")

    return re.sub(
        r"\^\{([^{}]*)\}|\^([0-9A-Za-zА-Яа-яЁё+-])", repl, text
    )


def _replace_arrows(text):
    for name, spoken in REACT_ARROWS.items():
        text = re.sub(REACT_ARROW_RE.pattern % {"name": name},
                      " %s " % spoken, text)
    text = text.replace("\\Equilibarrow", " стрелка равновесия ")
    text = re.sub(r"\\xleftarrow[A-Za-zА-Яа-я]*", " стрелка влево ", text)
    return text


def humanize_formula_alt(value):
    """Превращает alt формулы из LaTeX/речи MathJax в читаемый текст."""
    text = html.unescape(value or "").replace("\u00a0", " ").strip()
    if not text:
        return ""
    if STRUCT_RE.search(text):
        if "bzdr" in text:
            return "структурная формула: бензольное кольцо"
        if "polymer" in text:
            return "структурная формула полимера"
        return "структурная формула"

    # Изотопная запись: { в степени (133) _54Xe -> изотоп Xe-133.
    isotope = re.match(
        r"^\{\s*в\s+степени\s+левая\s+круглая\s+скобка\s*(\d+)\s*"
        r"правая\s+круглая\s+скобка\s*_(\d+)([A-Za-z]+)[.\s]*$", text
    )
    if isotope:
        return "изотоп %s-%s" % (isotope.group(3), isotope.group(1))

    # Речевые шаблоны MathJax для градусов и штриха.
    text = re.sub(
        r"в\s+степени\s+левая\s+круглая\s+скобка\s*\\circ\s*"
        r"правая\s+круглая\s+скобка",
        " градусов ", text
    )
    text = re.sub(r"\\circ\s*(?=[CС]\b|[CС][,. ]|$)", "градусов ", text)
    text = re.sub(
        r"в\s+степени\s+левая\s+круглая\s+скобка\s*\\prime\s*"
        r"правая\s+круглая\s+скобка",
        " штрих ", text
    )

    # Специальные макросы физики и химии.
    text = text.replace("\\mathcalE_инд", "ЭДС индукции")
    text = text.replace("\\mathcalE_и", "ЭДС источника")
    text = re.sub(r"\\mathcalE(?![A-Za-zА-Яа-я])", "ЭДС", text)
    text = text.replace("\\ChemForm", "")
    text = re.sub(
        r"\\overrightarrow(?:[ \t]*)([A-Za-zА-Яа-я]?)",
        lambda m: "вектор" + (" " + m.group(1) if m.group(1) else " "), text
    )
    text = re.sub(
        r"\\vec(?:[ \t]*)([A-Za-zА-Яа-я]?)",
        lambda m: "вектор" + (" " + m.group(1) if m.group(1) else " "), text
    )
    text = re.sub(
        r"\\Delta(?:[ \t]*)([A-Za-zА-Яа-я]?)",
        lambda m: "дельта" + (" " + m.group(1) if m.group(1) else " "), text
    )
    text = text.replace("\\ctgx", "котангенс x")
    text = _replace_arrows(text)

    def command_repl(match):
        return COMMANDS.get(match.group(1), "")

    text = CMDS_RE.sub(command_repl, text)
    text = NONLETTER_CMD_RE.sub(r"\1", text)
    text = text.replace("{", "").replace("}", "")

    # Речевые скобки из alt-текста MathJax.
    text = text.replace("левая круглая скобка", "(")
    text = text.replace("правая круглая скобка", ")")
    text = text.replace("левая квадратная скобка", "[")
    text = text.replace("правая квадратная скобка", "]")

    # Остатки речевых шаблонов MathJax.
    text = text.replace("начало аргумента:", " ")
    text = text.replace("начало аргумента", " ")
    text = text.replace("конец аргумента", " ")
    text = text.replace("корень из:", "корень из")
    text = text.replace("из:", "из ")
    text = text.replace("конец дроби", " ")
    text = text.replace("дробь:", "дробь")
    text = text.replace("числитель:", "числитель")
    text = text.replace("знаменатель:", "знаменатель")
    text = text.replace("конец системы", "")
    text = text.replace("конец совокупности", "")
    text = text.replace("м инус", "минус").replace("п люс", "плюс")
    text = re.sub(r"\barrow\b", "стрелка вправо", text)
    text = re.sub(r"градусов(?=[A-Za-zА-Яа-я])", "градусов ", text)

    text = text.replace("$", "")
    text = _convert_superscripts(text)
    text = _convert_subscripts(text)

    # Пробелы и пунктуация.
    text = re.sub(r"\s+", " ", text)
    text = re.sub(r"\s+([,.;:!?])", r"\1", text)
    text = re.sub(r",(?=[A-Za-zА-Яа-яЁё])", ", ", text)
    text = re.sub(r";(?=[A-Za-zА-Яа-яЁё0-9(])", "; ", text)
    text = re.sub(r"в степени \(([-−0-9.,]+)\)", r"в степени \1", text)
    text = re.sub(r"\)\s+([₀-₉₊₋₌₍₎]+)", r")\1", text)
    text = re.sub(r"\]\s+([₀-₉₊₋₌₍₎]+)", r"]\1", text)
    text = re.sub(r"\s*;\s*\.", ".", text)
    text = re.sub(r"\(\s+", "(", text)
    text = re.sub(r"\s+\)", ")", text)
    text = re.sub(r"\[\s+", "[", text)
    text = re.sub(r"\s+\]", "]", text)
    text = re.sub(r"\s{2,}", " ", text)
    text = text.strip(" ,;:")
    return text or "формула"


def humanize_formula_html(markup):
    """Заменяет alt у <img class="tex"> на человекочитаемый."""
    if not isinstance(markup, str) or "tex" not in markup:
        return markup

    def repl(match):
        tag = match.group(0)
        if not TEX_CLASS_RE.search(tag):
            return tag
        alt_match = ALT_RE.search(tag)
        if not alt_match:
            return tag
        raw = html.unescape(alt_match.group(1))
        nice = humanize_formula_alt(raw)
        if not nice or nice == raw:
            return tag
        new_alt = 'alt="%s"' % html.escape(nice, quote=True)
        return tag[:alt_match.start()] + new_alt + tag[alt_match.end():]

    return IMG_RE.sub(repl, markup)


def humanize_tasks(tasks):
    """Копия списка заданий с исправленными alt формул в html и options."""
    out = []
    for task in tasks:
        if not isinstance(task, dict):
            out.append(task)
            continue
        item = dict(task)
        if isinstance(item.get("html"), str):
            item["html"] = humanize_formula_html(item["html"])
        options = item.get("options")
        if isinstance(options, list):
            new_options = []
            for option in options:
                if isinstance(option, dict) and isinstance(option.get("html"), str):
                    option = dict(option)
                    option["html"] = humanize_formula_html(option["html"])
                new_options.append(option)
            item["options"] = new_options
        out.append(item)
    return out
