# Smart Line

An Israeli public-transport app that ranks routes by what actually happens on the road.

## Language

**Engine**:
The part of the app that answers its questions (plans, lines, stops, insights), running in the browser beside the screens.
_Avoid_: server, backend, API

**Engine client**:
The single place the screens ask the app's questions through, whether the answer comes from the Engine or the Edge.
_Avoid_: API client, api(), queries

**Operation**:
One named question the Engine client can answer, such as plan, insights or stops in an area.
_Avoid_: route, endpoint, request, call

**Edge**:
The small Cloudflare Worker that answers the few Operations a browser can't: address search, reverse lookup, live ETAs and feedback.
_Avoid_: server, worker (alone), backend
