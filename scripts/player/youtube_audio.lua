-- Only loaded by play_url.sh for a single watch URL. Keep mpv's path public.
local utils = require 'mp.utils'
local original, fast
local start = mp.get_time()

local function report(message)
    io.stderr:write(string.format("YouTube %s %.0f ms\n", message,
        (mp.get_time() - start) * 1000))
end

-- Run before mpv 0.40's built-in ytdl_hook (priority 10).
mp.add_hook("on_load", 5, function()
    original = mp.get_property("stream-open-filename", "")
    local line = io.stdin:read("*l")
    local data = line and utils.parse_json(line)
    if type(data) ~= "table" or type(data.url) ~= "string"
       or data.id ~= os.getenv("MS_YOUTUBE_ID")
       or not data.url:match("^https://[%w%.%-]+%.googlevideo%.com/") then
        report("fallback resolver")
        return
    end
    if data.agent ~= "" then mp.set_property("file-local-options/user-agent", data.agent) end
    if data.referrer ~= "" then mp.set_property("file-local-options/referrer", data.referrer) end
    if data.title ~= "" then mp.set_property("file-local-options/force-media-title", data.title) end
    fast = true
    mp.set_property("stream-open-filename", data.url)
    report("direct 140")
end)

-- When the CDN rejects the direct stream, let ytdl_hook retry the public URL once.
mp.add_hook("on_load_fail", 5, function()
    if fast then
        report("fallback opening")
        -- Same public video, outside the early hook's www-only pattern.
        local retry = original:gsub("^https://www%.youtube%.com/", "https://youtube.com/")
        mp.set_property("stream-open-filename", retry)
    else
        -- Prevent another attempt on a failed fallback's signed URL.
        mp.set_property("stream-open-filename", original)
    end
end)

mp.register_event("playback-restart", function() report("playback-restart") end)
