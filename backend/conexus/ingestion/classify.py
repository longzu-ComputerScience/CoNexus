"""Rule-based document classifier: is this a call for competition participation, an update, or something else?

Deliberately transparent: every decision carries the cues that produced it, so moderators can audit it and the
evaluation harness can measure it against labelled documents. Cue matching is diacritic-aware (see CueSet).

A document is labelled "competition" only when it both looks like a competition AND invites participation
(registration/submission wording). News about competitions (results, award stories) is not a call to join.
"""

from __future__ import annotations

from dataclasses import dataclass

from conexus.text import CueSet, fold, is_accented, keep_norm

COMPETITION = CueSet(
    [
        ("cuộc thi", 3.0),
        ("hội thi", 2.5),
        ("giải thưởng", 1.5),
        ("thể lệ", 2.0),
        ("vòng loại", 2.0),
        ("vòng chung kết", 2.0),
        ("chung kết", 1.2),
        ("vòng sơ khảo", 2.0),
        ("ban giám khảo", 1.5),
        ("đội thi", 2.0),
        ("thí sinh", 1.5),
        ("bài dự thi", 2.0),
        ("dự thi", 1.5),
        ("đăng ký dự thi", 2.5),
        ("hackathon", 3.0),
        ("datathon", 3.0),
        ("ideathon", 3.0),
        ("designathon", 3.0),
        ("olympic", 2.0),
        ("contest", 2.5),
        ("competition", 2.5),
        ("challenge", 1.5),
        ("case competition", 3.0),
        ("giải nhất", 1.5),
        ("giải nhì", 1.0),
        ("tổng giải thưởng", 2.0),
        ("prize", 1.5),
        ("prizes", 1.5),
        ("submission", 1.0),
        ("judging", 1.2),
        ("tranh tài", 1.5),
        ("sân chơi", 1.5),
        ("pitching", 1.0),
        ("ý tưởng khởi nghiệp", 1.2),
        ("startup", 0.6),
        ("nghiên cứu khoa học sinh viên", 1.5),
    ]
)
CALL_TO_ACTION = CueSet(
    [
        ("đăng ký", 1.0),
        ("đăng kí", 1.0),
        ("hạn chót", 1.5),
        ("hạn đăng ký", 2.0),
        ("nộp bài", 1.5),
        ("nộp hồ sơ", 1.5),
        ("link đăng ký", 2.0),
        ("form đăng ký", 2.0),
        ("mở đơn", 2.0),
        ("gửi bài", 1.0),
        ("register", 1.0),
        ("registration", 1.0),
        ("apply", 1.0),
        ("deadline", 1.5),
        ("submit", 1.0),
        ("sign up", 1.0),
        ("đối tượng tham gia", 1.5),
        ("đối tượng dự thi", 1.5),
        ("cách thức tham gia", 1.5),
        ("cách thức dự thi", 1.5),
        ("thời gian nhận bài", 1.5),
        ("hạn nộp", 1.5),
        ("link tham gia", 1.5),
        ("tham gia tại", 1.0),
        ("thời hạn", 0.5),
        ("nhận hồ sơ", 1.0),
        ("call for applications", 1.5),
        ("open for registration", 1.5),
        ("tiếp nhận tác phẩm", 1.5),
        ("nhận tác phẩm", 1.5),
        ("gửi tác phẩm", 1.5),
        ("nộp tác phẩm", 1.5),
        ("cách thức đăng ký", 1.5),
        ("hướng dẫn đăng ký", 1.5),
        ("hạn cuối", 1.5),
        ("application period", 1.5),
        ("how to apply", 1.5),
        ("how to enter", 1.5),
        ("entries open", 1.5),
        ("entries close", 1.5),
    ]
)
UPDATE = CueSet(
    [
        ("gia hạn", 3.0),
        ("kết quả", 2.0),
        ("công bố", 1.0),
        ("danh sách đội", 2.0),
        ("vào vòng", 2.0),
        ("trao giải", 2.0),
        ("lễ tổng kết", 2.0),
        ("thay đổi", 1.0),
        ("tạm hoãn", 2.0),
        ("hủy bỏ", 1.5),
        ("recap", 2.0),
        ("winners", 2.0),
        ("extended", 2.5),
        ("deadline extension", 3.0),
        ("đăng quang", 2.0),
        ("vinh danh", 1.5),
        ("finalists", 3.0),
        ("công bố top", 3.0),
        ("danh sách thí sinh", 2.0),
    ]
)

# Pages that sell or hand out seats in the audience of a competition night are events, not calls to compete.
AUDIENCE = CueSet(
    [
        ("gala", 3.0),
        ("đêm chung kết", 3.0),
        ("final night", 3.0),
        ("vé tham dự", 3.0),
        ("mua vé", 3.0),
        ("khán giả", 2.0),
    ]
)
NEWS = CueSet(
    [
        ("giành", 2.0),
        ("đoạt giải", 3.0),
        ("đạt giải", 3.0),
        ("vô địch", 2.5),
        ("dẫn đầu", 2.0),
        ("thành tích", 2.0),
        ("chiến thắng", 1.5),
        ("lọt top", 2.0),
        ("bế mạc", 2.5),
        ("khai mạc", 2.0),
        ("trao giải", 2.0),
        ("tổng kết", 2.0),
        ("đăng quang", 2.5),
        ("vinh danh", 2.0),
        ("tham dự lễ", 2.0),
        ("won", 1.5),
        ("winners", 2.0),
        ("recap", 2.5),
    ]
)
NEGATIVE = {
    "scholarship": CueSet([("học bổng", 4.0), ("scholarship", 4.0), ("trợ cấp", 2.0)]),
    "event": CueSet(
        [
            ("hội thảo", 2.5),
            ("workshop", 2.5),
            ("webinar", 3.0),
            ("talkshow", 3.0),
            ("tọa đàm", 2.5),
            ("khóa đào tạo", 3.5),
            ("khoá đào tạo", 3.5),
            ("khóa học", 1.5),
            ("tập huấn", 2.5),
            ("seminar", 2.5),
            ("ngày hội", 2.0),
            ("chương trình đào tạo", 2.0),
            ("career fair", 2.5),
            ("open day", 2.5),
        ]
    ),
    "recruitment": CueSet(
        [
            ("tuyển dụng", 4.0),
            ("tuyển thực tập", 3.5),
            ("internship", 2.5),
            ("việc làm", 2.5),
            ("tuyển cộng tác viên", 3.0),
            ("tuyển thành viên", 2.0),
        ]
    ),
    "other": CueSet(
        [
            ("lịch thi", 3.0),
            ("tốt nghiệp", 3.0),
            ("học phí", 3.0),
            ("bảo hiểm", 3.0),
            ("điểm rèn luyện", 2.5),
            ("đăng ký học phần", 3.0),
            ("nhắc nhở", 2.0),
            ("lịch nghỉ", 2.0),
            ("thăng hạng", 3.0),
            ("tuyển sinh", 3.0),
        ]
    ),
}


@dataclass
class Classification:
    label: str
    score: float
    reasons: list[str]


class _Doc:
    def __init__(self, title: str, body: str):
        self.raw_t, self.raw_b = title, body
        self.keep_t, self.keep_b = keep_norm(title), keep_norm(body)
        self.fold_t, self.fold_b = fold(title), fold(body)
        self.accented = is_accented(title + " " + body[:2000])

    def score(self, cues: CueSet) -> tuple[float, list[str], bool]:
        total, reasons, in_title = 0.0, [], False
        t_hits = {c: n for c, _, n in cues.hits(self.raw_t, self.keep_t, self.fold_t, self.accented)}
        b_hits = {c: n for c, _, n in cues.hits(self.raw_b, self.keep_b, self.fold_b, self.accented)}
        for cue, w, *_ in cues.cues:
            t, b = t_hits.get(cue, 0), min(b_hits.get(cue, 0), 3)
            if t or b:
                total += w * (2 * min(t, 1) + 0.5 * b)
                reasons.append(f"{'title' if t else 'body'}:{fold(cue.lstrip('='))}")
                in_title = in_title or bool(t)
        return total, reasons, in_title


def classify(title: str | None, text: str) -> Classification:
    d = _Doc(title or "", text[:20000])
    comp, comp_r, title_comp = d.score(COMPETITION)
    # Presence-based: one clear "how to take part" cue is enough, repetition adds nothing.
    cta_hits = {c for c, _, _ in CALL_TO_ACTION.hits(d.raw_b, d.keep_b, d.fold_b, d.accented)}
    cta_hits |= {c for c, _, _ in CALL_TO_ACTION.hits(d.raw_t, d.keep_t, d.fold_t, d.accented)}
    cta = sum(w for c, w, *_ in CALL_TO_ACTION.cues if c in cta_hits)
    cta_r = [f"cta:{fold(c)}" for c in sorted(cta_hits)]
    upd, upd_r, title_upd = d.score(UPDATE)
    news, news_r, title_news = d.score(NEWS)
    negatives = {k: d.score(c) for k, c in NEGATIVE.items()}
    best_neg_label, (best_neg, neg_r, title_neg) = max(negatives.items(), key=lambda kv: kv[1][0])

    if title_neg and not title_comp:
        return Classification(best_neg_label, round(best_neg, 2), neg_r)
    aud, aud_r, title_aud = d.score(AUDIENCE)
    if title_aud:
        return Classification("event", round(aud, 2), ["audience_event", *aud_r])
    if comp >= 6.0 and (title_comp or comp > best_neg * 1.5):
        if title_upd and upd >= 5.0:
            return Classification("competition_update", round(upd + comp / 2, 2), upd_r + comp_r)
        # Title-only checks are used during discovery; a missing body cannot prove absence of a call to action.
        body_known = len(text) > 200
        if body_known and cta < 2.0 and (title_news or news >= 4.0):
            return Classification("other", round(news, 2), ["news_about_competition", *news_r])
        if body_known and cta < 1.0:
            return Classification("unknown", round(comp, 2), ["no_call_to_action", *comp_r])
        return Classification("competition", round(comp - best_neg / 2, 2), comp_r + cta_r)
    if best_neg >= 4.0:
        return Classification(best_neg_label, round(best_neg, 2), neg_r)
    if comp >= 3.0:
        return Classification("unknown", round(comp, 2), comp_r)
    return Classification("other", 0.0, comp_r + neg_r)
