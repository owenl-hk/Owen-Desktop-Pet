import { LIGHT_SCENES } from "../public/light-scenes.js";
import { LIGHT_ID } from "../server/home-assistant.js";
import { validateToolCall } from "../server/skyshade/validator.js";

export function manualValidations(body) {
  let calls;
  if (body && Object.hasOwn(body, "preset")) {
    if (
      typeof body.preset !== "string" ||
      !Object.hasOwn(LIGHT_SCENES, body.preset) ||
      Object.keys(body).some((key) => key !== "preset")
    )
      throw Object.assign(new Error("Choose a known SkyShade light scene."), {
        status: 400,
      });
    const preset = LIGHT_SCENES[body.preset];
    calls = [
      {
        name: "light_set_brightness",
        arguments: { device_id: LIGHT_ID, brightness_pct: preset.brightness },
      },
      {
        name: "light_set_color_temp",
        arguments: { device_id: LIGHT_ID, kelvin: preset.kelvin },
      },
    ];
  } else calls = [{ name: body?.tool, arguments: body?.arguments }];
  return calls.map((call) => {
    const validation = validateToolCall(call, [
      { id: LIGHT_ID, type: "lights" },
    ]);
    if (!validation.ok)
      throw Object.assign(new Error(validation.reason), { status: 400 });
    return validation;
  });
}
