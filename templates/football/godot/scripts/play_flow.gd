extends CanvasLayer
## The ready screen, pause and play-again, shared by every Godot template (keep the copies the same).
##
## main.gd adds it to normal runs, never to --studio-smoke runs. The game waits, paused, behind a screen
## with its name, its goal and the controls. Any key, click, tap or gamepad button starts it, and that
## input still reaches the game (so the first click can also take the mouse for looking around). P
## pauses and carries on; it frees the mouse while paused. Once the game is won or over, Enter plays
## again. Keys typed into a text box (a villager's chat) are left alone.
##
## While the game waits or is paused it cannot run its own _process, so this keeps its performance
## numbers coming (report_stats on the game): Game Studio reads them to know the game is still drawing.
## Each change of state is reported as {"type": "flow", "state": ...} telemetry.

const STATS_SECONDS := 0.5
const MODIFIERS := [KEY_SHIFT, KEY_CTRL, KEY_ALT, KEY_META, KEY_CAPSLOCK]

var _game: Node
var _goal: Callable
var _restart: Callable
var _state := "ready"
var _stats_time := 0.0
var _shade: ColorRect
var _title: Label
var _goal_label: Label
var _controls_label: Label
var _prompt: Label


## game: the main node (its hud is checked for won or ended, and report_stats keeps the numbers coming).
## goal: returns the goal to show. restart: starts the game again from the beginning.
func setup(game: Node, goal: Callable, restart: Callable) -> void:
	_game = game
	_goal = goal
	_restart = restart


func _ready() -> void:
	layer = 90
	process_mode = Node.PROCESS_MODE_ALWAYS
	_build()
	_show("ready")


## "ready", "paused" or "playing".
func state() -> String:
	return _state


func _build() -> void:
	_shade = ColorRect.new()
	_shade.color = Color(0.03, 0.03, 0.08, 0.78)
	_shade.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(_shade)
	_shade.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	var center := CenterContainer.new()
	center.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_shade.add_child(center)
	center.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	var box := VBoxContainer.new()
	box.mouse_filter = Control.MOUSE_FILTER_IGNORE
	box.add_theme_constant_override("separation", 14)
	center.add_child(box)
	_title = _label(36, Color("#ffd98a"))
	_goal_label = _label(20, Color.WHITE)
	_controls_label = _label(15, Color(1, 1, 1, 0.75))
	_prompt = _label(18, Color("#9fd3ff"))
	for l in [_title, _goal_label, _controls_label, _prompt]:
		box.add_child(l)


func _label(size: int, color: Color) -> Label:
	var l := Label.new()
	l.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	l.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	l.custom_minimum_size = Vector2(560, 0)
	l.mouse_filter = Control.MOUSE_FILTER_IGNORE
	l.add_theme_font_size_override("font_size", size)
	l.add_theme_color_override("font_color", color)
	l.add_theme_constant_override("outline_size", 4)
	l.add_theme_color_override("font_outline_color", Color(0, 0, 0, 0.55))
	return l


func _show(next: String) -> void:
	_state = next
	# With --studio-telemetry the game prints it, so Game Studio (and its self-test) can follow along.
	if _game != null and _game.has_method("_emit"):
		_game.call("_emit", {"type": "flow", "state": next})
	if next == "playing":
		_shade.visible = false
		get_tree().paused = false
		return
	var goal := str(_goal.call()) if _goal.is_valid() else ""
	var hud = _game.get("hud") if _game != null else null
	_title.text = "Paused" if next == "paused" else str(ProjectSettings.get_setting("application/config/name", "Ready"))
	_goal_label.text = goal
	_goal_label.visible = goal != ""
	_controls_label.text = str(hud.call("help_text")) if hud != null and hud.has_method("help_text") else ""
	_controls_label.visible = _controls_label.text != ""
	_prompt.text = "Press P to carry on" if next == "paused" else "Press any key or click to play"
	_shade.visible = true
	_stats_time = 0.0
	get_tree().paused = true
	if next == "paused" and Input.mouse_mode == Input.MOUSE_MODE_CAPTURED:
		Input.mouse_mode = Input.MOUSE_MODE_VISIBLE


func _over() -> bool:
	var hud = _game.get("hud") if _game != null else null
	return hud != null and (hud.get("won") == true or hud.get("ended") == true)


func _typing() -> bool:
	var focus := get_viewport().gui_get_focus_owner()
	return focus is LineEdit or focus is TextEdit


func _input(event: InputEvent) -> void:
	var key := event as InputEventKey
	var pressed_key := key != null and key.pressed and not key.echo and not MODIFIERS.has(key.keycode)
	var click := (event is InputEventMouseButton and (event as InputEventMouseButton).pressed) \
		or (event is InputEventScreenTouch and (event as InputEventScreenTouch).pressed) \
		or (event is InputEventJoypadButton and (event as InputEventJoypadButton).pressed)
	match _state:
		"ready":
			# Not marked as handled: the key, click, tap or button that starts the game also reaches it.
			if pressed_key or click:
				_show("playing")
		"paused":
			if pressed_key and key.keycode == KEY_P:
				get_viewport().set_input_as_handled()
				_show("playing")
		"playing":
			if not pressed_key or _typing():
				return
			if key.keycode == KEY_P:
				get_viewport().set_input_as_handled()
				_show("paused")
			elif (key.keycode == KEY_ENTER or key.keycode == KEY_KP_ENTER) and _over() and _restart.is_valid():
				get_viewport().set_input_as_handled()
				get_tree().paused = false
				_restart.call()


func _process(delta: float) -> void:
	if _state == "playing":
		return
	_stats_time += delta
	if _stats_time >= STATS_SECONDS and _game != null and _game.has_method("report_stats"):
		_stats_time = 0.0
		_game.call("report_stats")
