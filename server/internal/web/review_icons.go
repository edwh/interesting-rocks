package web

import "html/template"

// reviewIcons are the icons of the review cards, plain strokes on a 24 by 24 grid like the app's own (uiIcons.ts). They are
// drawn in the page, so nothing is fetched, and are decorative: each stands beside a word or a hidden label.
var reviewIcons = map[string]string{
	"user":     "M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM4.5 20c.6-4 3.6-6 7.5-6s6.9 2 7.5 6",
	"calendar": "M5 6h14v14H5zM5 10.5h14M9 3.5V7M15 3.5V7",
	"pin":      "M12 21s7-6.5 7-11.5a7 7 0 0 0-14 0C5 14.5 12 21 12 21zM12 7a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z",
	"access":   "M4 7h16v3.5a1.5 1.5 0 0 0 0 3V17H4v-3.5a1.5 1.5 0 0 0 0-3zM14 7v2M14 11v2M14 15v2",
	"gone":     "M6 21V4M6 5h11l-2.5 3.5L17 12H6",
	"detail":   "M4 20l1-4L16 5l3 3L8 19zM14 7l3 3",
	"note":     "M4 5h16v11h-9l-4 4v-4H4z",
	"camera":   "M4 8h4l1.5-2.5h5L16 8h4v11H4zM12 10a3.2 3.2 0 1 0 0 6.4 3.2 3.2 0 0 0 0-6.4z",
	"arrow":    "M4 12h15M13 6l6 6-6 6",
	"north":    "M12 20V5M6 11l6-6 6 6",
	"check":    "M5 12.5l4.5 4.5L19 7.5",
	"cross":    "M6 6l12 12M18 6L6 18",
	"map":      "M9 4L3 6.5V20l6-2.5 6 2.5 6-2.5V4l-6 2.5zM9 4v13.5M15 6.5V20",
	"alert":    "M12 4l9 16H3zM12 10v4M12 17h.01",
	"mute":     "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM5.6 5.6l12.8 12.8",
	"eye":      "M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z",
	"lock":     "M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3",
	"clock":    "M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17zM12 7.5V12l3 2",
	"copies":   "M8 8h12v12H8zM16 8V4H4v12h4",
	"book":     "M5 4h12a2 2 0 0 1 2 2v14H7a2 2 0 0 1-2-2zM5 18a2 2 0 0 1 2-2h12",
	"people":   "M9 5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7zM2.5 19.5c.5-3.5 3-5 6.5-5s6 1.5 6.5 5M16 5.5a3.2 3.2 0 0 1 0 6M18 15c2 .6 3.2 2 3.5 4.5",
}

func icon(name string) template.HTML {
	return template.HTML(`<svg class="i i-` + name + `" viewBox="0 0 24 24" aria-hidden="true"><path d="` + reviewIcons[name] + `"/></svg>`)
}
