# Mati City GPS

All 26 barangays start enabled. Super Admin → System → Service area controls new bookings and matching. GPS sharing for existing trips continues. Location permissions, freshness, accuracy, driver distance, road access and fare rules are separate checks.

## Data and limitations

NAMRIA and PSA through [OCHA COD-AB](https://data.humdata.org/dataset/cod-ab-phl), [CC BY-IGO 3.0](https://creativecommons.org/licenses/by/3.0/igo/). Adapted from [James Faeldon's high resolution map](https://github.com/faeldon/philippines-json-maps/blob/be2ab87b468623889f7cf6d5bc6c3991f0ffb596/2023/geojson/municities/hires/bgysubmuns-municity-1102509000.0.1.json). Names and PSGC identifiers match the 2026 Q3 medium-resolution dataset used for the 26 independent test points. Each exterior ring is delta encoded in longitude and latitude at 1e-5 degrees. All multipart shapes are included. The source has no holes.

These simplified boundaries are an operational approximation. Interior matches take precedence over an edge tolerance of about 22 metres. To retain existing coastal pickup points, the Central waterfront pilot corridor has a local allowance up to 355 metres and the listed Dahican Beach pin retains a 20 metre radius. Some such points may appear offshore. Confirm a road-accessible meeting point. The local street archive retains its original extent. The map can use the existing OpenFreeMap style or local outlines beyond it.

## License
MIT License

Copyright (c) James Faeldon.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
