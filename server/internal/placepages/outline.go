package placepages

import (
	"encoding/json"
	"math"
	"strconv"
	"strings"
	"sync"
)

// outline is the land of Britain and Ireland, each piece a list of kilometres east and north (project).
type outline struct {
	rings                  [][]float64
	minX, minY, maxX, maxY float64
}

// project puts a position on the flat: kilometres east of the line 2° west, where British maps have their middle, and
// kilometres north of the equator. Areas keep their size, and at this scale it looks like any map of Britain.
func project(lat5, lon5 int) (x, y float64) {
	lat := float64(lat5) / 1e5
	return (float64(lon5)/1e5 + 2) * 111.32 * math.Cos(lat*math.Pi/180), lat * 111.2
}

func loadOutline(name string) outline {
	var raw [][]int // longitude and latitude in thousandths of a degree, in turn
	if err := json.Unmarshal(asset(name), &raw); err != nil {
		panic("placepages: " + err.Error())
	}
	o := outline{minX: math.Inf(1), minY: math.Inf(1), maxX: math.Inf(-1), maxY: math.Inf(-1)}
	for _, r := range raw {
		ring := make([]float64, 0, len(r))
		for i := 0; i+1 < len(r); i += 2 {
			x, y := project(r[i+1]*100, r[i]*100)
			ring = append(ring, x, y)
			o.minX, o.maxX = math.Min(o.minX, x), math.Max(o.maxX, x)
			o.minY, o.maxY = math.Min(o.minY, y), math.Max(o.maxY, y)
		}
		o.rings = append(o.rings, ring)
	}
	return o
}

// frame turns kilometres into the picture's pixels.
type frame struct{ x, y, scale float64 }

func (f frame) at(x, y float64) (px, py float64) { return f.x + x*f.scale, f.y - y*f.scale }

// fit puts the whole outline in the middle of a box.
func (o outline) fit(x, y, w, h float64) frame {
	s := math.Min(w/(o.maxX-o.minX), h/(o.maxY-o.minY))
	return frame{x: x + (w-s*(o.maxX-o.minX))/2 - s*o.minX, y: y + (h-s*(o.maxY-o.minY))/2 + s*o.maxY, scale: s}
}

// The small map on the page, drawn once as an SVG path: mapW by mapH, with room round the land for a pin on its edge.
const (
	mapW = 360
	mapH = 500
)

var pageMap = sync.OnceValue(func() (m struct {
	path  string
	frame frame
}) {
	o := loadOutline("outline-page.json")
	m.frame = o.fit(16, 16, mapW-32, mapH-32)
	var b strings.Builder
	for _, ring := range o.rings {
		px, py := 0, 0
		for i := 0; i < len(ring); i += 2 {
			fx, fy := m.frame.at(ring[i], ring[i+1])
			x, y := int(math.Round(fx)), int(math.Round(fy))
			switch {
			case i == 0:
				b.WriteString("M" + strconv.Itoa(x) + " " + strconv.Itoa(y) + "l")
			case x == px && y == py:
				continue
			default:
				b.WriteString(strconv.Itoa(x-px) + " " + strconv.Itoa(y-py) + " ")
			}
			px, py = x, y
		}
		b.WriteString("z")
	}
	m.path = b.String()
	return m
})
