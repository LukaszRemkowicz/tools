#target photoshop
// Saves the picture open in Photoshop as a JPG for social media, without circles in the sky.
//
// A grain-free sky comes out of an 8-bit JPG in steps that follow the corona's light and show as circles, and the
// service's own compression makes them worse. Grey grain breaks the steps in brightness. The steps in COLOUR (a sky
// going from blue to brown) need a soft grain in the colour alone. Both are set so that they survive the service's
// step down from 2048 to 1080 px.
//
// Works on a duplicate: the open document is neither changed nor saved. The file goes beside it and overwrites nothing.
// Run: File > Scripts > Browse...   Tried in Photoshop 2027 on macOS; the strengths were set on a simulated
// recompression (1080 px, JPEG quality 72), not on a real post.

var SOCIAL = {
    side: 2048,    // longer side in pixels (a smaller picture is not enlarged)
    grey: 26,      // strength of the grey grain, 0-100 (26 = about 1 % of the full range)
    colour: 18,    // strength of the grain in the colour alone, 0-100 (18 = about one level of 255)
    suffix: "_social_2048"
};

function socialGrainLayer(d, name, percent, mono, blur, opacity) {
    var w = d.artLayers.add(), s = new SolidColor();
    w.name = name;
    s.rgb.red = s.rgb.green = s.rgb.blue = 127.5;
    d.selection.selectAll();
    d.selection.fill(s);
    d.selection.deselect();
    w.applyAddNoise(percent, NoiseDistribution.GAUSSIAN, mono);
    w.applyGaussianBlur(blur);
    w.blendMode = BlendMode.LINEARLIGHT;   // mid grey changes nothing, the grain is added to the picture
    w.opacity = opacity;
    return w;
}

function socialNewFile(folder, name) {
    var f = new File(folder + "/" + name + ".jpg"), i = 2;
    while (f.exists) f = new File(folder + "/" + name + "_" + (i++) + ".jpg");   // never overwrites
    return f;
}

function socialSave(o, folder) {
    var units = app.preferences.rulerUnits, dialogs = app.displayDialogs, d = null, k = null, out, w, h, base, light, j;
    try {
        app.preferences.rulerUnits = Units.PIXELS;
        app.displayDialogs = DialogModes.NO;
        d = o.duplicate("social_temporary", true);
        d.flatten();
        if (d.mode != DocumentMode.RGB) d.changeMode(ChangeMode.RGB);
        if (d.bitsPerChannel != BitsPerChannelType.SIXTEEN) d.bitsPerChannel = BitsPerChannelType.SIXTEEN;
        if (d.colorProfileType == ColorProfile.NONE) d.colorProfileName = "sRGB IEC61966-2.1";
        else d.convertProfile("sRGB IEC61966-2.1", Intent.RELATIVECOLORIMETRIC, true, false);
        w = d.width.as("px"); h = d.height.as("px");
        if (Math.max(w, h) > SOCIAL.side) {
            if (w >= h) d.resizeImage(UnitValue(SOCIAL.side, "px"), null, null, ResampleMethod.BICUBICAUTOMATIC);
            else d.resizeImage(null, UnitValue(SOCIAL.side, "px"), null, ResampleMethod.BICUBICAUTOMATIC);
        }
        // A new, empty document: the picture's metadata (place, camera, history) stay out of the file.
        k = d;
        d = app.documents.add(k.width, k.height, 72, "social_clean", NewDocumentMode.RGB, DocumentFill.WHITE, 1, BitsPerChannelType.SIXTEEN, "sRGB IEC61966-2.1");
        app.activeDocument = k;
        k.artLayers[0].duplicate(d, ElementPlacement.PLACEATBEGINNING);
        k.close(SaveOptions.DONOTSAVECHANGES); k = null;
        app.activeDocument = d;
        d.flatten();
        base = d.artLayers[0];
        if (SOCIAL.colour > 0) {
            light = base.duplicate();   // brings the picture's own brightness back: only the grain in the colour stays
            socialGrainLayer(d, "colour", 100, false, 6, SOCIAL.colour).move(light, ElementPlacement.PLACEAFTER);
            light.blendMode = BlendMode.LUMINOSITY;
            d.activeLayer = light;
        }
        if (SOCIAL.grey > 0) socialGrainLayer(d, "grey", 5, true, 0.6, SOCIAL.grey);
        d.flatten();
        d.bitsPerChannel = BitsPerChannelType.EIGHT;
        out = socialNewFile(folder, o.name.replace(/\.[^.]+$/, "") + SOCIAL.suffix);
        j = new JPEGSaveOptions();
        j.quality = 12; j.embedColorProfile = true; j.formatOptions = FormatOptions.STANDARDBASELINE; j.matte = MatteType.NONE;
        d.saveAs(out, j, true, Extension.LOWERCASE);
    } finally {
        if (k) k.close(SaveOptions.DONOTSAVECHANGES);
        if (d && d !== k) d.close(SaveOptions.DONOTSAVECHANGES);
        app.activeDocument = o;
        app.preferences.rulerUnits = units;
        app.displayDialogs = dialogs;
    }
    return out;
}

function socialStart() {
    if (!app.documents.length) { alert("Open a picture first."); return; }
    var o = app.activeDocument, folder;
    if (o.bitsPerChannel == BitsPerChannelType.THIRTYTWO) { alert("This picture has 32 bits per channel. Change it to 16 first (Image > Mode)."); return; }
    try { folder = o.path; } catch (e) { folder = Folder.selectDialog("Where should the file go?"); }
    if (!folder) return;
    try { alert("Saved:\n" + socialSave(o, folder).fsName); }
    catch (e) { alert("The file could not be saved.\n" + e); }
}

socialStart();
