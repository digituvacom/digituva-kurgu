# Digituva Kurgu — shared contract (all agents follow this; propose changes only in your final report)
Goal: user types in Claude "join these wedding clips"; Claude drives Adobe Premiere Pro 2027 (v27, Windows 11) through our MCP server and our UXP panel.
All user-facing strings TURKISH (correct ğüşıöç). Code/comments English. Brand colours light blue #4FC3F7 -> purple #8E5CF7.
User decisions: Claude itself matches colours between clips. Never stop midway to ask; everything uncertain is collected and shown AT THE END as a "şurası elle düzeltilecek" list (panel list + red timeline markers). Original footage is never modified or deleted. Every run builds a NEW sequence. Target 15-20 min for typical wedding (1-2h footage), so analysis must sample, not decode everything at full res.

## Layout
server/ Node ESM (agent A) · panel/ UXP plugin, plain JS, no build step (agent B) · media/ titles, fonts, looks, overlays (agent C). Stay in your own dir.
Runs on Windows: use path.join, spawn with args array (never shell strings), handle Turkish characters and spaces in paths. Work dir: <home>/DigituvaKurgu (not AppData: Claude Desktop's AppData writes are hidden from Premiere). Binaries: env FFMPEG_PATH / FFPROBE_PATH, else bundled server/bin/ffmpeg.exe|ffprobe.exe, else PATH. The bundled Windows ffmpeg is an 8.0 build).

## Bridge (server = WebSocket server, panel = client)
ws://127.0.0.1:47827 bound to 127.0.0.1 only. First message from panel: {"type":"hello","token":TOKEN,"version":"1.0.0","host":"27.x"}; wrong/missing token -> close. TOKEN is made per computer by the server in <home>/DigituvaKurgu/baglanti-anahtari.txt; the panel reads that file. It never ships in a package.
Server->panel {"id":n,"cmd":"name","args":{}}; panel->server {"id":n,"ok":true,"result":{}} or {"id":n,"ok":false,"error":"Turkish msg","code":"..."}.
Server->panel events (no id): {"type":"progress","job":"..","pct":0-100,"text":".."}, {"type":"warnings","items":[{time,severity:"elle"|"bilgi",text}]}.
Panel->server events: {"type":"request","action":"cancel"} ; {"type":"request","action":"template","key":K,"kind":"title"|"overlay","id":..,"text","subtitle","color","duration","width","height","fps"}, answered by {"type":"template","key":K,"state":"drawing"|"ready"|"failed","pct","path","duration","name","error"}. Template files always have alpha, so they work when dropped by hand. Panel auto-reconnects every 3s.

## Panel commands (times in seconds, tracks 0-based)
- ping -> {version, projectName, sequenceName}
- project_info -> {name,path,items:[{id,name,path,bin}],sequences:[{name,id,active}]}
- import_files {paths[],bin} -> {items:[{path,id}]} (skip already imported)
- create_sequence {name,basedOnPath,width,height,fps} -> {id,name,width,height,fps}
- place_clips {sequence?,clips:[{path,in,out,start,videoTrack,audioTrack,keepAudio:bool,name?}]} -> {placed:[{ref,start,end,ok,error?}]}   ref = "v<track>:<index>" resolved again at use time by start time
- timeline_info {sequence?} -> {fps,duration,video:[{track,items:[{index,name,path,start,end,in,out}]}],audio:[same]}
- set_color {items:[{track,start,params:{exposure,contrast,highlights,shadows,whites,blacks,temperature,tint,saturation,vibrance,fadedFilm,sharpen}}]} Lumetri Basic/Creative units; adds Lumetri if missing, else updates; reads back; -> {results:[{start,ok,missingParams[]}]}
- set_transform {items:[{track,start,scale,position:[x,y] normalised,rotation,opacity,keyframes?:{scale:[[t,v]],opacity:[[t,v]],position:[[t,[x,y]]]}}]} t relative to clip start
- set_blend {items:[{track,start,mode:"screen"|"normal"|..}]}
- add_transitions {items:[{track,start,edge:"start"|"end",type:"cross_dissolve"|"dip_black"|"dip_white"|"film_dissolve"|matchName,duration}]}
- add_effect {items:[{track,start,effect:matchName,params:{}}]}; list_effects -> {video[],audio[],transitions[]}; dump_effect_params {track,start}
- set_volume {items:[{track,start,db,keyframes?}]}; mute_track {track,muted,kind}
- trim {track,start,newIn?,newOut?,newStart?,newEnd?}; move {track,start,to}; remove {items[{kind,track,start}],ripple}; split {track,at}
- add_markers {items:[{time,name,comment,color:"red"|..,duration?}]}; clear_markers {onlyOurs}
- template_target {sequence?} -> {sequence,width,height,fps,playhead}; insert_template {path,start,duration,name?,bin?} -> {track,start,end}: lowest free picture track from V2 up
- stash_template {path,bin?}: only into the bin; apply_to_selection {params}|{transition,edge}; apply_fx {id}: panel/fx.js, Premiere's own effects on the clip, all or nothing (a layer may list alternatives, the first installed one is used); apply_motion {id}: panel/motions.js preset on the clips selected in Premiere
- export_frame {time,path,width,height} -> {path}
- export_sequence {path,preset,mode:"ame"|"now"}; set_playhead {time}; save_project
Every mutation is one undoable transaction. Errors never crash the panel.

## Media module API (agent C, ESM, imported by server from ../../media/index.mjs, bundled later side by side)
- listLooks() -> [{id,name,description,params(same keys as set_color.params),category}] ; luts at media/luts/<id>.cube
- listFonts() -> [{id,family,category,file}] ; listTitleStyles() -> [{id,name,description,category,defaultFont,defaults}] ; listOverlays()
- renderTitle({style,text,subtitle,font,color,accent,size,position,duration,width,height,fps,outPath,ffmpegPath,onProgress}) -> {path,duration,width,height,hasAlpha:true} : ProRes 4444 .mov with alpha
- previewTitle(sameArgs,{time}) -> PNG Buffer ; renderOverlay({id,duration,width,height,fps,seed,outPath,ffmpegPath,onProgress}) -> {path,blend:"screen"|"normal"} ; previewOverlay
Uses @napi-rs/canvas only.
- Premiere 26.3-27.0 can refuse an action while it is being created ("script object is no longer valid", "nullptr was dereferenced"), most often right after many calls. H.commitMany / H.commitOne repeat such a step with freshly fetched objects for up to 24 s per command; nothing has been written when that happens. New writing commands must go through them and pass a renew().
