// Relay servers (TURN) for phones that can't connect to each other directly.
//
// Phones normally talk straight to each other. Mobile data and office or venue Wi-Fi often block
// that, and then each phone keeps its own totals. A relay fixes it: both phones connect out to
// the relay and it passes the (encrypted) game data between them. Direct connections are still
// used whenever they work; the relay is only the fallback.
//
// To turn it on, paste the servers your TURN provider gives you into the list below, in this
// shape (most providers show exactly this as "ICE servers"):
//
//   {urls: 'turn:example.relay.metered.ca:80', username: '…', credential: '…'},
//   {urls: 'turn:example.relay.metered.ca:443?transport=tcp', username: '…', credential: '…'},
//   {urls: 'turns:example.relay.metered.ca:443?transport=tcp', username: '…', credential: '…'},
//
// Include the port 443 entries: they get through strict networks. These values are visible to
// anyone who opens the site, so use a provider account that is limited to this, and remove them
// (or rotate the password) when you no longer need them.
//
// To check that the relay itself works, open the site with ?relay added to the address on every
// device: that forbids direct connections, so the game only syncs if the relay does.
export const TURN_SERVERS = [
]
