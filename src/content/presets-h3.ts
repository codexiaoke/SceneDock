// 内置方法预设的 H3 英文正文。按 MiniMax H3 提示规范：结构与描述用英文，只写可见可听的确定内容；
// 插入位置由 presets.ts 按类别决定（画风与光影在 detailed_description 开头，摄影、导演、特效与提示方法
// 在其末尾，环境声入 overall_soundscape，配乐入 non_diegetic_music，音色入 subject_definitions）。
// 键为 `${category}-${slug}`，占位符与 presets.ts 中声明的选项一致。
export const h3Bodies: Record<string, string> = {
  // 画风：共享美术
  'visual-natural':
    'The scene follows a natural contemporary realist look: true human proportions, real fabric folds and everyday wear, unretouched skin texture, and a believable lived-in space whose details serve the characters’ actions.',
  'visual-documentary':
    'The scene follows a restrained observational documentary look: muted colors, real ambient light, and natural clothing materials. The space may hold ordinary clutter, and each frame is organized around what the person is actually doing.',
  'visual-warm-film':
    'The scene follows a warm film look: gentle warm tones, soft highlights, shadows that keep their detail, and fine film grain. Skin tones stay natural and the image never turns uniformly yellow.',
  'visual-cool-night':
    'The scene follows a cool night look in blue-grey tones while skin stays believable. Every light source has a clear position, background highlights are restrained, and actions remain readable in the dark areas.',
  'visual-black-white':
    'The scene is rendered in black and white, separating people, clothing, and space through tonal contrast and texture. Faces, hands, and key objects keep their tonal detail instead of falling into solid black.',
  'visual-youth':
    'The scene follows a clear, fresh look with soft natural light, light but never overexposed colors, and everyday materials, keeping each person’s individual features and real body proportions.',
  'visual-period':
    'The scene follows a soft, low-saturation period look for the space and costumes, with visible wear on metal, wood, and paper. Period objects follow the established setting of the scene.',
  'visual-cel':
    'The scene follows a cel-animation look with clean outlines, simple color fills, and two to three distinct shading levels. Character silhouettes and costume markings stay stable, backgrounds stay structurally clear, and movement keeps a consistent sense of weight.',
  'visual-line-art':
    'The scene follows a 2D line-art look: clean lines of varying weight describe the people and the space, with only a few colors for separation. Body structure and points of contact stay intact through each action.',
  'visual-watercolor':
    'The scene follows a soft watercolor look with transparent color layers, soft edges, and a modest paper texture. Faces and the key action areas stay clear, and color never bleeds past the characters’ outlines.',
  'visual-ink':
    'The scene follows an ink-wash look, organizing the space with ink density and a few restrained colors. Depth stays readable, empty space surrounds the actual staging, and people and key props keep stable outlines.',
  'visual-paper':
    'The scene follows a layered paper-craft look: characters and sets are built from stacked paper pieces with cut edges and a light paper grain. Shadows show the distance between layers, and moving pieces stay connected.',
  'visual-clay':
    'The scene follows a clay-animation look with soft clay volumes, slight handmade texture, and simple materials. Bodies move with weight, and facial expressions stay simple and readable.',
  'visual-stop-motion':
    'The scene follows a handmade stop-motion look: objects keep handmade edges and surface detail, and motion has a slight stepped cadence while the intent and direction of each action stay clear.',
  'visual-low-poly':
    'The scene follows a low-poly 3D look with distinct geometric facets, simple materials, and layered lighting. Character silhouettes, costume colors, and the set structure stay stable.',
  'visual-graphic':
    'The scene follows a flat graphic look with simple shapes, a limited palette, and clear foreground-to-background layering. Any text is left for post-production, and actions keep their direction and points of contact.',
  'visual-soft-3d':
    'The scene follows a soft 3D look with clean volumes, soft diffuse shading, and restrained surface highlights. Head-to-body proportions follow the character design, and costumes and hair stay consistent.',
  'visual-noir':
    'The scene follows a low-key noir look: motivated local light sources shape silhouettes and depth while unrelated background areas stay dim. Eyes and hand movements remain clearly readable.',
  'visual-pastel':
    'The scene follows a soft pastel look with low contrast, delicate pastel colors, and gentle lighting, while skin tones and the materials of the space stay distinct. Details center on the current action.',
  'visual-industrial':
    'The scene follows a restrained industrial look with real metal, concrete, and glass materials and a contrast between cool and warm light. Skin tones and clothing are never swallowed by the background colors.',

  // 摄影
  'camera-locked':
    'The camera stays locked off; the scene progresses through the complete action and the characters’ movement within the frame, keeping {{target}} clearly visible with no unmotivated camera movement.',
  'camera-push':
    'The shot begins as a medium-wide view that establishes the person and the surroundings, then pushes in at {{speed}} pace toward {{target}}, ending in a close shot that reads the reaction. The subject grows continuously in frame with no sudden zoom.',
  'camera-pull':
    'The shot first shows {{target}} clearly, then pulls back at {{speed}} pace to reveal the people or space directly connected to it, ending on a readable framing.',
  'camera-lateral':
    'The camera tracks laterally from {{direction}} at {{speed}} pace, following {{target}}. The subject’s contact with the ground and the background parallax stay continuous, and the camera never passes through obstacles.',
  'camera-rear-follow':
    'The camera follows from behind the subject at a steady distance along their actual path, revealing the space ahead at doorways and corners without passing through walls.',
  'camera-front-follow':
    'The subject walks forward while the camera dollies backward in front of them, leaving room for their gaze and direction of travel; the distance and the footsteps stay continuous.',
  'camera-arc':
    'The camera makes a limited arc around {{target}} at {{speed}} pace, keeping a reference object in view; it does not circle a full turn or pass through anyone.',
  'camera-rise':
    'The camera starts from a readable position near the person and slowly rises, gradually revealing the space relevant to the current action; the scale of person and environment changes continuously.',
  'camera-lower':
    'The camera descends smoothly from a high position to near {{target}}, ending in a position that serves the person’s action, with no random rotation during the descent.',
  'camera-overhead':
    'A clear high-angle overhead framing shows the positions of the people, the tabletop, or the path in relation to each other, keeping key hand actions and objects unobstructed.',
  'camera-low-angle':
    'A low camera position observes the person and the space, keeping the floor and background as references without exaggerated facial distortion; the angle serves the current relationship between the characters.',
  'camera-over-shoulder':
    'An over-the-shoulder shot from the foreground person’s side looks at the other person. The foreground shoulder takes only a small part of the frame and never blocks the other person’s eyes or hands, and eyelines stay consistent through the dialogue.',
  'camera-reaction':
    'After the action or line lands, the shot clearly holds on the reaction of the person receiving it, keeping their eyeline and body change, without unrelated close-ups breaking cause and effect.',
  'camera-subjective':
    'The camera takes the character’s point of view at the position and height from which they can actually see, with a clear target of attention and spatial direction; it shows nothing that character could not see.',
  'camera-foreground':
    'Foreground, subject, and background layers establish distance. The key action sits on a clearly readable plane, and any foreground occlusion has a clear purpose.',
  'camera-focus-follow':
    'Focus continuously follows {{target}} as it moves, keeping the body and the key point of contact sharp, and never drifts to the background at the key moment.',
  'camera-rack-focus':
    'Focus starts on the near object, then racks smoothly to a distant target that matters to the scene, keeping the spatial relationship between the two readable.',
  'camera-long-take':
    'One continuous take covers the subject’s complete action and reaction, adjusting the framing along the actual path, with no hidden jump cuts, position swaps, or identity changes.',
  'camera-pan':
    'The camera pans with purpose from the current point of interest to {{target}}; both the start and end points are recognizable, and the shot holds long enough afterward to read the new information.',
  'camera-tilt':
    'From a fixed position the camera tilts with purpose from the current point of interest to {{target}}, without changing the real height relationships in the space.',
  'camera-handheld':
    'A slight, motivated handheld breathing movement keeps {{target}} at the center of attention, with a level horizon and readable action and no random shake.',
  'camera-wide':
    'A wide establishing view first shows the spatial relationship between the people, the entrances, and the key objects, keeping the start and end of the current action within a readable frame.',
  'camera-detail':
    'A close view shows the hand, object, or facial detail directly connected to the plot. Ownership and the direction of the action are established first, with no decorative macro shots.',
  'camera-two-shot':
    'A two-shot keeps the distance, eyelines, and body relationship between the two people clear in one frame; the composition adjusts as the relationship changes instead of standing them side by side facing the camera.',

  // 光影：共享美术
  'lighting-window':
    'The key light comes from a window in the scene, giving faces natural side lighting while the shadow side keeps readable detail.',
  'lighting-overcast':
    'Soft diffuse light from an overcast sky or large soft source gives gentle shadows and natural skin tones while materials keep some volume.',
  'lighting-practical':
    'Visible or clearly motivated practical lamps in the scene provide the main light; their color temperature matches the wall reflections, with no unmotivated spotlight on faces.',
  'lighting-backlight':
    'A soft light source behind the subject outlines the silhouette while the front keeps moderate fill; hair and clothing edges never blow out.',
  'lighting-hard-side':
    'Directional hard side light creates clear structural shadows while faces, hands, and objects keep the necessary detail; actions are never hidden in solid black.',
  'lighting-night':
    'Night lighting comes from real streetlights, window light, or lamps. Highlights are restrained and the dark areas still show walking paths and points of contact.',
  'lighting-rain':
    'Wet surfaces reflect the real light sources around them, with reflections placed according to the ground and the viewing angle; rain streaks and puddles never hide the key action.',
  'lighting-sunset':
    'Low warm sunlight outlines the edges of the people and the space, with consistent shadow direction, while faces stay recognizable.',
  'lighting-mixed':
    'Two real light sources in the scene create a cool-warm contrast whose boundary falls where the people stand; when someone crosses it, the light color changes continuously.',
  'lighting-bright':
    'The image is bright and clean, keeping tonal detail in white objects and skin; the lighting is even while people still separate from the background.',
  'lighting-rim':
    'A {{strength}} rim light from a fixed, motivated direction separates the subject from the background, without a glowing outline around every edge.',
  'lighting-color':
    'Skin tones and neutral colors stay believable while one or two dominant colors serve the focus of the scene; objects do not each get a different saturated color.',

  // 导演方法
  'creative-action-dialogue':
    'The characters speak while completing the concrete action in front of them. Pauses in the dialogue are tied to changes in their hands, eyeline, or body; nobody stops moving just to recite lines in turn.',
  'creative-interrupt':
    'It is clear who is speaking and which piece of information makes the other person interrupt. The interruption produces a visible reaction or change of action, and the interrupted line may stay naturally unfinished.',
  'creative-action-reaction':
    'The causing action reads clearly first, then the receiver reacts, and finally the actual consequence remains in frame; no unrelated simultaneous action dilutes the cause and effect.',
  'creative-pause':
    'During the pause the person still changes eyeline, breathing, hand, or position, and when it ends their attitude or action has clearly changed; the pause is never an empty hold to fill time.',
  'creative-space':
    'The relationship changes through concrete actions such as stepping closer, making room, blocking the way, handing something over, or turning away, with the contact and the path through the space kept visible.',
  'creative-sound-first':
    'A sound with a clear source is heard first, and the person’s eyeline or movement then reveals its source; the sound and the following image stay continuous in position and timing.',
  'creative-reveal':
    'The person’s reaction to the information is shown clearly first, and only then the specific thing that caused it, so information meant for later is not revealed early.',
  'creative-match-action':
    'Across the cut the same action continues with the same direction, gesture, and object position; the cut serves coverage of the action and never repeats the whole action.',
  'creative-restraint':
    'Emotion comes through concrete goals, eyeline, and changes of action, with layered changes in face and voice, and no automatic shouting, crying, or exaggerated posing.',
  'creative-comedy':
    'The characters earnestly try to solve the problem in front of them, and the humor comes from the gap between their effort and the actual result, keeping the reaction and the consequence without stacking extra gags.',
  'creative-ensemble':
    'In the group, the current actor, the observers, and the responder are clear. Everyone else keeps an activity that belongs to the scene, and people do not all talk at once.',
  'creative-continuity':
    'Each character’s appearance, costume, held objects, and position continue from the previous action. Entrances and exits follow readable paths, with no unexplained hand switches or teleporting.',

  // 声音：环境与动作声（overall_soundscape）
  'sound-clear-dialogue':
    'Ambience and music stay underneath the dialogue, leaving clear space for each line, which comes from the speaking person in sync with their movement.',
  'sound-restrained':
    'Voices stay at a natural, restrained volume with clear purpose, and pauses connect to the current action; quiet speech is never mechanical whispering or mumbling.',
  'sound-distance':
    'Near sounds carry clear detail while distant sounds lose volume and high frequencies naturally; as people or the camera move, the sense of distance changes continuously.',
  'sound-room':
    'A light room tone that matches the space, such as ventilation, equipment hum, or distant outside sound, continues underneath; the room is never completely silent and never drowns the dialogue in a constant drone.',
  'sound-street':
    'Distant traffic, crowd murmur, and nearby action sounds are layered according to the actual location, positioned to match the image, while dialogue stays clear.',
  'sound-rain':
    'Rain sounds different indoors, by the window, and outside; nearby drips are layered over the continuous distant rain instead of one flat white noise.',
  'sound-footsteps':
    'Footsteps, sitting down, and picking up or setting down objects sound exactly at the moments of contact, with timbres that match the real floor and object materials and no repeated identical sound.',
  'sound-cloth':
    'Clothing rustle and body movement sounds occur only when the movement actually happens, at a restrained volume, never as a constant rustling.',
  'sound-objects':
    'Object impacts and placements have a clear point of contact, material, and force, and any rattle or ring-out lasts as long as the actual space allows.',
  'sound-notification':
    'An alert tone comes from a real device in the scene, triggered by the corresponding action, with a clear short length that does not cover dialogue that must be heard.',
  'sound-music-enter':
    'Music enters at a clear emotional or story beat, drops under the dialogue, and fades out naturally at the end or the transition instead of staying at one level throughout.',
  'sound-silence':
    'In the moment for watching or waiting, music and non-essential sounds drop away while real ambience, breathing, and contact sounds remain, giving the silence a sense of space.',

  // 音色：写入 subject_definitions
  'voice-youth-male':
    '{{subject}} speaks in a clear, natural young adult male voice at a medium pitch, with a {{delivery}} delivery, {{pace}}, keeping the same vocal identity throughout the scene.',
  'voice-youth-female':
    '{{subject}} speaks in a clear, natural young adult female voice, bright but never shrill, with a {{delivery}} delivery, {{pace}}, without added cutesy or breathy tones.',
  'voice-middle-male':
    '{{subject}} speaks in a middle-aged male voice with natural depth, with a {{delivery}} delivery, {{pace}}, without a forced low voice or announcer tone.',
  'voice-middle-female':
    '{{subject}} speaks in a mature, warm middle-aged female voice, with a {{delivery}} delivery, {{pace}}; emotion comes from the purpose of each line and the change of action.',
  'voice-elder-male':
    '{{subject}} speaks in a warm elderly male voice that carries its age, with a {{delivery}} delivery, {{pace}}, without automatic weak trembling or excessive hoarseness.',
  'voice-elder-female':
    '{{subject}} speaks in a natural elderly female voice that carries its age, with a {{delivery}} delivery, {{pace}}, with clear articulation and no mechanical vibrato standing in for age.',
  'voice-neutral':
    '{{subject}} speaks in a clear, natural voice without emphasized gender traits, with a {{delivery}} delivery, {{pace}}, staying consistent for the same person.',
  'voice-narration':
    '{{subject}} narrates in a clear, close but not intimate voiceover, with a {{delivery}} delivery, {{pace}}. The narration is distinct from the on-set dialogue and does not take over moments meant for watching the action.',

  // 特效
  'effect-mist':
    'A {{strength}} mist with clear spatial layering fills the scene and drifts slowly with the air, keeping the people, entrances, and key actions readable.',
  'effect-dust':
    'A few fine dust particles float in a real beam of light, varied in size and motion, never filling the frame evenly or covering faces.',
  'effect-reflection':
    'A reflection in real glass, a mirror, or water in the scene reveals information; the relationship between the reflective surface and the subject is established first, and the reflection follows the geometry of the space.',
  'effect-rain':
    'Raindrops make small splashes and ripples on the surfaces they actually hit, with consistent motion, reflections, and materials, never as random particles covering the whole frame.',
  'effect-screen-light':
    'When a real screen near the person changes brightness or color, the light on their face and the reflections around them change continuously, keeping the light direction and the person’s position.',
  'effect-shadow':
    'A shadow cast by a clear light source announces the approaching subject before it appears, moving in line with the subject’s path and the light direction.',
  'effect-occlusion':
    'A real foreground object in the scene briefly fills the frame and then reveals the next point of interest; its movement has a cause, never an unexplained black frame.',
  'effect-match-cut':
    'Adjacent shots connect through one clear matching shape or movement while keeping the order of events; no on-screen interface text is generated.',
  'effect-light-change':
    'A real lamp in the scene goes from bright to dark or dark to bright with a {{strength}} change, and the related objects, people, and shadows change with it.',
  'effect-wind':
    'A {{strength}} wind shows through clothing hems, hair, paper, or plants, with consistent direction and variation, while the people keep their movements under control.',

  // 提示方法
  'prompt-action-order':
    'Preserve the dependencies of each action: establish contact before transfer, support before release, and the cause before its consequence. Independent movements, speech, and listening reactions may overlap when physically compatible; show the required result without forcing everyone to wait in turns.',
  'prompt-dialogue-owner':
    'Each line belongs to its marked speaker and is spoken once. The listener may react while hearing it, and compatible physical action continues during speech. Time replies or interruptions to the information actually heard, preserve the intended words, and add no unassigned speech or narration.',
  'prompt-space-anchor':
    'Doorways, the table edge, windows, or fixed objects anchor every position, defining each person’s facing, eyeline, and path, and the spatial relationships stay continuous through the action.',
  'prompt-continuity':
    'Each person’s identity, hairstyle, costume, and held objects follow their reference and stay consistent through turns, occlusion, and changes of distance; the multiple views on a character board are one person, never several.',
  'prompt-duration':
    'Within the clip length the key action and the necessary reaction play out completely, with no empty waiting, unrelated extra actions, repeated lines, or a frozen ending added to fill time.',
  'prompt-natural-pace':
    'Action and dialogue advance in continuous, clear beats; pauses fall where a person receives information or changes action, leaving time to understand each line and see each key action.',
};
