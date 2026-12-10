extends CanvasLayer
## 3D Character Select screen shown before play starts when world.json defines a `characters` roster.
## Builds an isolated 3D turntable stage with a glowing pedestal, live character model/figure,
## styled dossier card with stat bars, bottom roster cards, and a "STEP INSIDE" button.

const Models := preload("res://scripts/models.gd")
const PlayerScript := preload("res://scripts/player.gd")

const STAGE_ORIGIN := Vector3(0.0, -45.0, 0.0)

var _main: Node3D
var _roster: Array = []
var _world_name := ""
var _theme_name := "cyberpunk"
var _index := 0
var _active := false

var _stage: Node3D
var _turntable: Node3D
var _preview_root: Node3D
var _camera: Camera3D
var _pedestal_ring: MeshInstance3D

var _kicker: Label
var _name_label: Label
var _tagline_label: Label
var _tags_box: HBoxContainer
var _dossier_name: Label
var _dossier_rows: VBoxContainer
var _stats_box: VBoxContainer
var _cards_box: HBoxContainer
var _card_buttons: Array = []


func setup(main_node: Node3D, roster: Array, world_name: String, theme_name: String) -> void:
	_main = main_node
	_roster = roster
	_world_name = world_name
	_theme_name = theme_name if theme_name != "" else "cyberpunk"
	layer = 10
	_active = true
	var player: Node = _main.get_node_or_null("Player")
	if player != null:
		player.set("controls_enabled", false)
	var hud: CanvasLayer = _main.get_node_or_null("HUD") as CanvasLayer
	if hud != null:
		hud.visible = false
	Input.mouse_mode = Input.MOUSE_MODE_VISIBLE
	_build_stage()
	_build_ui()
	_select(0)


func _process(delta: float) -> void:
	if not _active:
		return
	if _turntable != null:
		_turntable.rotation.y += delta * 0.55


func _unhandled_input(event: InputEvent) -> void:
	if not _active:
		return
	if event is InputEventKey and event.is_pressed() and not event.is_echo():
		var key := (event as InputEventKey).keycode
		if key == KEY_LEFT or key == KEY_A:
			_select((_index - 1 + _roster.size()) % _roster.size())
			get_viewport().set_input_as_handled()
		elif key == KEY_RIGHT or key == KEY_D:
			_select((_index + 1) % _roster.size())
			get_viewport().set_input_as_handled()
		elif key == KEY_ENTER or key == KEY_KP_ENTER or key == KEY_SPACE:
			_confirm()
			get_viewport().set_input_as_handled()


func _accent_hex() -> String:
	match _theme_name:
		"cozy":
			return "#e6a96b"
		"fantasy":
			return "#d4af37"
		"default":
			return "#7fd9cb"
		_:
			return "#38e8d8"


func _cta_hex() -> String:
	match _theme_name:
		"cozy":
			return "#c97d3d"
		"fantasy":
			return "#b88a28"
		"default":
			return "#2e8f80"
		_:
			return "#d9a94b"


func _build_stage() -> void:
	_stage = Node3D.new()
	_stage.name = "CharacterSelectStage"
	_stage.position = STAGE_ORIGIN
	_main.add_child(_stage)

	# Dark backdrop room with subtle arch/pillars so the character silhouette pops.
	var back := MeshInstance3D.new()
	var back_mesh := BoxMesh.new()
	back_mesh.size = Vector3(14.0, 9.0, 0.3)
	back.mesh = back_mesh
	back.material_override = _std_mat("#120e1e", 0.9)
	back.position = Vector3(0.0, 3.0, -3.2)
	_stage.add_child(back)

	# Glowing arched window panel behind the turntable
	var window_glow := MeshInstance3D.new()
	var win_mesh := BoxMesh.new()
	win_mesh.size = Vector3(3.8, 5.6, 0.15)
	window_glow.mesh = win_mesh
	window_glow.material_override = _std_mat("#261c47", 0.4, 0.65)
	window_glow.position = Vector3(0.0, 2.8, -3.0)
	_stage.add_child(window_glow)

	# Vertical neon skyline bars inside the arch
	var bars := [[-1.1, 2.2, "#ff4fd8"], [-0.5, 3.0, "#38e8d8"], [0.3, 2.6, "#8b5cf6"], [1.0, 2.0, "#f2b84b"]]
	for b in bars:
		var bar := MeshInstance3D.new()
		var bm := BoxMesh.new()
		bm.size = Vector3(0.28, float(b[1]), 0.08)
		bar.mesh = bm
		bar.material_override = _std_mat(str(b[2]), 0.3, 1.2)
		bar.position = Vector3(float(b[0]), float(b[1]) / 2.0 + 0.3, -2.88)
		_stage.add_child(bar)

	# Floor
	var floor_mesh := MeshInstance3D.new()
	var fm := PlaneMesh.new()
	fm.size = Vector2(14.0, 14.0)
	floor_mesh.mesh = fm
	floor_mesh.material_override = _std_mat("#1c1724", 0.55)
	_stage.add_child(floor_mesh)

	# Circular pedestal + glowing rim
	var base := MeshInstance3D.new()
	var cyl := CylinderMesh.new()
	cyl.top_radius = 1.35
	cyl.bottom_radius = 1.48
	cyl.height = 0.24
	base.mesh = cyl
	base.material_override = _std_mat("#252030", 0.35)
	base.position = Vector3(0.0, 0.12, 0.0)
	_stage.add_child(base)

	_pedestal_ring = MeshInstance3D.new()
	var ring := TorusMesh.new()
	ring.inner_radius = 1.28
	ring.outer_radius = 1.38
	_pedestal_ring.mesh = ring
	_pedestal_ring.material_override = _std_mat(_accent_hex(), 0.2, 2.0)
	_pedestal_ring.position = Vector3(0.0, 0.24, 0.0)
	_stage.add_child(_pedestal_ring)

	_turntable = Node3D.new()
	_turntable.position = Vector3(0.0, 0.24, 0.0)
	_stage.add_child(_turntable)

	_preview_root = Node3D.new()
	_turntable.add_child(_preview_root)

	# Three-point studio lighting for the showcase
	var key := OmniLight3D.new()
	key.light_color = Color("#fff0d9")
	key.light_energy = 2.6
	key.omni_range = 10.0
	key.position = Vector3(2.2, 3.2, 3.0)
	_stage.add_child(key)

	var rim_l := OmniLight3D.new()
	rim_l.light_color = Color("#ff5cc8")
	rim_l.light_energy = 2.0
	rim_l.omni_range = 8.0
	rim_l.position = Vector3(-2.8, 2.4, -1.2)
	_stage.add_child(rim_l)

	var rim_r := OmniLight3D.new()
	rim_r.light_color = Color("#38e8d8")
	rim_r.light_energy = 2.0
	rim_r.omni_range = 8.0
	rim_r.position = Vector3(2.8, 2.2, -1.2)
	_stage.add_child(rim_r)

	_camera = Camera3D.new()
	_camera.position = Vector3(0.0, 1.55, 3.85)
	_camera.fov = 44.0
	_stage.add_child(_camera)
	_camera.look_at(STAGE_ORIGIN + Vector3(0.0, 1.15, 0.0), Vector3.UP)
	_camera.current = true


func _build_ui() -> void:
	var root := Control.new()
	root.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	add_child(root)

	# Subtle top/bottom vignette scrims so text stays ultra-legible over the 3D scene
	var top_bar := ColorRect.new()
	top_bar.color = Color(0.04, 0.03, 0.09, 0.35)
	top_bar.mouse_filter = Control.MOUSE_FILTER_IGNORE
	root.add_child(top_bar)
	top_bar.set_anchors_and_offsets_preset(Control.PRESET_TOP_WIDE)
	top_bar.offset_bottom = 190

	# Top-left character title block
	var header := VBoxContainer.new()
	header.position = Vector2(36, 28)
	header.add_theme_constant_override("separation", 6)
	header.mouse_filter = Control.MOUSE_FILTER_IGNORE
	root.add_child(header)

	_kicker = _label("", 13, Color(_accent_hex()))
	header.add_child(_kicker)
	_name_label = _label("", 64, Color("#f7f4e8"))
	header.add_child(_name_label)
	_tagline_label = _label("", 16, Color(0.95, 0.94, 0.98, 0.9))
	_tagline_label.custom_minimum_size = Vector2(460, 0)
	_tagline_label.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	header.add_child(_tagline_label)
	_tags_box = HBoxContainer.new()
	_tags_box.add_theme_constant_override("separation", 8)
	header.add_child(_tags_box)

	# Top-right Dossier panel
	var dossier := PanelContainer.new()
	dossier.add_theme_stylebox_override("panel", _panel_style(Color(0.05, 0.04, 0.11, 0.88), Color(_accent_hex()), 2, 6, 18))
	root.add_child(dossier)
	dossier.set_anchors_and_offsets_preset(Control.PRESET_TOP_RIGHT, Control.PRESET_MODE_MINSIZE, 32)
	dossier.offset_left = -360
	dossier.offset_top = 28
	dossier.offset_right = -32
	var dbox := VBoxContainer.new()
	dbox.custom_minimum_size = Vector2(300, 0)
	dbox.add_theme_constant_override("separation", 10)
	dossier.add_child(dbox)

	_dossier_name = _label("", 20, Color("#ffffff"))
	dbox.add_child(_dossier_name)
	_dossier_rows = VBoxContainer.new()
	_dossier_rows.add_theme_constant_override("separation", 5)
	dbox.add_child(_dossier_rows)
	var sep := ColorRect.new()
	sep.color = Color(_accent_hex())
	sep.color.a = 0.35
	sep.custom_minimum_size = Vector2(0, 1)
	dbox.add_child(sep)
	_stats_box = VBoxContainer.new()
	_stats_box.add_theme_constant_override("separation", 8)
	dbox.add_child(_stats_box)

	# Bottom bar: hint left, character cards center, STEP INSIDE button right
	var bottom := MarginContainer.new()
	bottom.add_theme_constant_override("margin_left", 36)
	bottom.add_theme_constant_override("margin_right", 36)
	bottom.add_theme_constant_override("margin_bottom", 28)
	root.add_child(bottom)
	bottom.set_anchors_and_offsets_preset(Control.PRESET_BOTTOM_WIDE, Control.PRESET_MODE_MINSIZE, 0)
	bottom.grow_vertical = Control.GROW_DIRECTION_BEGIN

	var bar := HBoxContainer.new()
	bar.alignment = BoxContainer.ALIGNMENT_CENTER
	bar.add_theme_constant_override("separation", 24)
	bottom.add_child(bar)

	var hint := _label("← / →  SWITCH RUNNER     ENTER  STEP INSIDE", 13, Color(1, 1, 1, 0.72))
	hint.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	bar.add_child(hint)

	_cards_box = HBoxContainer.new()
	_cards_box.add_theme_constant_override("separation", 12)
	bar.add_child(_cards_box)
	for i in range(_roster.size()):
		var entry: Dictionary = _roster[i]
		var btn := Button.new()
		btn.custom_minimum_size = Vector2(124, 68)
		btn.text = "%02d\n%s" % [i + 1, str(entry.get("name", "Runner")).to_upper()]
		btn.add_theme_font_size_override("font_size", 15)
		btn.pressed.connect(_select.bind(i))
		_cards_box.add_child(btn)
		_card_buttons.append(btn)

	var right_spacer := Control.new()
	right_spacer.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	bar.add_child(right_spacer)

	var cta := Button.new()
	cta.text = "  STEP INSIDE  →  "
	cta.custom_minimum_size = Vector2(210, 56)
	cta.add_theme_font_size_override("font_size", 18)
	cta.add_theme_color_override("font_color", Color("#121018"))
	cta.add_theme_color_override("font_hover_color", Color("#121018"))
	cta.add_theme_stylebox_override("normal", _panel_style(Color(_cta_hex()), Color("#fff1c1"), 2, 6, 14))
	cta.add_theme_stylebox_override("hover", _panel_style(Color(_cta_hex()).lightened(0.14), Color("#ffffff"), 2, 6, 14))
	cta.add_theme_stylebox_override("pressed", _panel_style(Color(_cta_hex()).darkened(0.1), Color("#fff1c1"), 2, 6, 14))
	cta.pressed.connect(_confirm)
	bar.add_child(cta)


func _select(idx: int) -> void:
	if _roster.is_empty():
		return
	_index = clampi(idx, 0, _roster.size() - 1)
	var entry: Dictionary = _roster[_index]
	var cname := str(entry.get("name", "Runner"))
	var accent := str(entry.get("color", _accent_hex()))

	_kicker.text = "RUNNER SELECT  //  %s  //  %02d OF %02d" % [_world_name.to_upper(), _index + 1, _roster.size()]
	_name_label.text = cname.to_upper()
	_tagline_label.text = str(entry.get("tagline", ""))
	_dossier_name.text = cname.to_upper()

	# Update tags
	for c in _tags_box.get_children():
		c.queue_free()
	for tag in entry.get("tags", []):
		var chip := PanelContainer.new()
		chip.add_theme_stylebox_override("panel", _panel_style(Color(0.06, 0.08, 0.14, 0.82), Color(accent), 1, 4, 6))
		chip.add_child(_label(str(tag).to_upper(), 11, Color("#e8f8f5")))
		_tags_box.add_child(chip)

	# Update dossier details
	for c in _dossier_rows.get_children():
		c.queue_free()
	var fields := [
		["ROLE", str(entry.get("role", ""))],
		["HOME", str(entry.get("home", ""))],
		["SIGNATURE", str(entry.get("signature", ""))],
		["WEAKNESS", str(entry.get("weakness", ""))],
	]
	for pair in fields:
		if pair[1] == "":
			continue
		var row := HBoxContainer.new()
		row.add_theme_constant_override("separation", 10)
		var k := _label(pair[0], 11, Color(_accent_hex()))
		k.custom_minimum_size = Vector2(88, 0)
		var v := _label(pair[1], 13, Color("#f2f4f8"))
		v.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		v.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
		row.add_child(k)
		row.add_child(v)
		_dossier_rows.add_child(row)

	# Update stat bars
	for c in _stats_box.get_children():
		c.queue_free()
	for st in entry.get("stats", []):
		if typeof(st) != TYPE_DICTIONARY:
			continue
		var srow := HBoxContainer.new()
		srow.add_theme_constant_override("separation", 8)
		var slabel := _label(str(st.get("label", "")).to_upper(), 11, Color(0.88, 0.9, 0.95, 0.88))
		slabel.custom_minimum_size = Vector2(104, 0)
		srow.add_child(slabel)
		var val := clampi(int(st.get("value", 50)), 0, 100)
		var track := ColorRect.new()
		track.color = Color(1.0, 1.0, 1.0, 0.14)
		track.custom_minimum_size = Vector2(140, 8)
		track.size_flags_vertical = Control.SIZE_SHRINK_CENTER
		var fill := ColorRect.new()
		fill.color = Color(accent)
		fill.size = Vector2(140.0 * float(val) / 100.0, 8.0)
		track.add_child(fill)
		srow.add_child(track)
		var num := _label(str(val), 12, Color(_accent_hex()))
		num.custom_minimum_size = Vector2(28, 0)
		num.horizontal_alignment = HORIZONTAL_ALIGNMENT_RIGHT
		srow.add_child(num)
		_stats_box.add_child(srow)

	# Highlight selected card
	for i in range(_card_buttons.size()):
		var btn: Button = _card_buttons[i]
		var chosen := i == _index
		var card_col := Color(str((_roster[i] as Dictionary).get("color", _accent_hex())))
		btn.add_theme_color_override("font_color", Color.WHITE if chosen else Color(0.85, 0.87, 0.92, 0.82))
		btn.add_theme_stylebox_override(
			"normal",
			_panel_style(Color(0.10, 0.08, 0.18, 0.94) if chosen else Color(0.05, 0.05, 0.10, 0.78), card_col if chosen else Color(1, 1, 1, 0.22), 2 if chosen else 1, 6, 8)
		)
		btn.add_theme_stylebox_override(
			"hover",
			_panel_style(Color(0.13, 0.11, 0.22, 0.94), card_col, 2, 6, 8)
		)

	# Update 3D turntable preview & pedestal glow
	if _pedestal_ring != null:
		_pedestal_ring.material_override = _std_mat(accent, 0.2, 2.0)
	_update_preview(entry)


func _update_preview(entry: Dictionary) -> void:
	for c in _preview_root.get_children():
		c.queue_free()
	var model_cfg = entry.get("character", null)
	if typeof(model_cfg) == TYPE_DICTIONARY and str((model_cfg as Dictionary).get("asset", "")) != "":
		var rel := str((model_cfg as Dictionary).get("asset", ""))
		var inst := Models.instance(rel)
		if inst != null:
			_preview_root.add_child(inst)
			Models.fit_height(inst, float((model_cfg as Dictionary).get("height", 1.8)))
			var ap := Models.animation_player(inst)
			var idle := Models.resolve(ap, str((model_cfg as Dictionary).get("idle", "")), "idle")
			if idle != "":
				Models.play(ap, idle, true, 0.0)
			return
	var fig := PlayerScript.build_stylized_figure(str(entry.get("color", "#3ea4a0")), str(entry.get("accent", "#993c64")))
	fig.rotation_degrees.y = 180.0
	_preview_root.add_child(fig)


func _confirm() -> void:
	if not _active:
		return
	_active = false
	var chosen: Dictionary = _roster[_index] if not _roster.is_empty() else {}
	var player: Node = _main.get_node_or_null("Player")
	if player != null:
		if not chosen.is_empty():
			player.call("apply_roster_character", chosen)
			var world: Node = _main.get_node_or_null("World")
			if world != null:
				world.call("apply_style", player)
		var cam := player.get_node_or_null("CameraArm/Camera") as Camera3D
		if cam != null:
			cam.current = true
		player.set("controls_enabled", true)
	var hud: CanvasLayer = _main.get_node_or_null("HUD") as CanvasLayer
	if hud != null:
		hud.visible = true
	if _stage != null:
		_stage.queue_free()
	queue_free()


func _std_mat(hex: String, rough: float = 0.7, emission: float = 0.0) -> StandardMaterial3D:
	var m := StandardMaterial3D.new()
	m.albedo_color = Color(hex)
	m.roughness = rough
	if emission > 0.0:
		m.emission_enabled = true
		m.emission = Color(hex)
		m.emission_energy_multiplier = emission
	return m


func _panel_style(bg: Color, border: Color, border_w: int, radius: int, pad: int) -> StyleBoxFlat:
	var s := StyleBoxFlat.new()
	s.bg_color = bg
	s.border_color = border
	s.set_border_width_all(border_w)
	s.set_corner_radius_all(radius)
	s.content_margin_left = pad
	s.content_margin_right = pad
	s.content_margin_top = pad
	s.content_margin_bottom = pad
	return s


func _label(text: String, font_size: int, color: Color) -> Label:
	var l := Label.new()
	l.text = text
	l.add_theme_font_size_override("font_size", font_size)
	l.add_theme_color_override("font_color", color)
	l.add_theme_color_override("font_outline_color", Color(0, 0, 0, 0.85))
	l.add_theme_constant_override("outline_size", 4)
	l.mouse_filter = Control.MOUSE_FILTER_IGNORE
	return l
