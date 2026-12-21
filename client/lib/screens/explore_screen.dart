import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../models/kalaam_model.dart';
import '../providers/kalaam_provider.dart';
import '../services/api_service.dart';
import '../widgets/category_tile.dart';

// Explore: the app version of the website's category pages — pick a
// category, see everyone who recited or wrote kalaams in it, then open a
// reciter/shayar to see their kalaams. Data comes from /kalaams/index and is
// cached so it works offline.

const _kTeal = Color(0xFF234547);
const _kIndexCacheKey = 'kalaam_index_v1';

class _Palette {
  final bool isDark;
  const _Palette(this.isDark);
  factory _Palette.of(BuildContext c) => _Palette(Theme.of(c).brightness == Brightness.dark);

  Color get pageBg => isDark ? const Color(0xFF0A0A0A) : Colors.white;
  Color get cardBg => isDark ? const Color(0xFF161616) : Colors.white;
  Color get muted => isDark ? const Color(0xFF1A1A1A) : const Color(0xFFF4F4F4);
  Color get textPrimary => isDark ? Colors.white : Colors.black;
  Color get textSecondary => isDark ? const Color(0xFFCFCFCF) : const Color(0xFF545454);
  Color get textMuted => const Color(0xFFA0A0A0);
  Color get accent => isDark ? const Color(0xFF7BB9BD) : _kTeal;
  Color get divider => isDark ? const Color(0xFF262626) : const Color(0xFFEDEDED);
}

// ─── Category copy (same as the website) ──────────────────────────────────

class CategoryInfo {
  final String label, plural, intro, reciters, reciter;
  const CategoryInfo(this.label, this.plural, this.reciters, this.reciter, this.intro);

  static const all = <String, CategoryInfo>{
    'nauha': CategoryInfo('Nauha', 'Nauhas', 'Nauha khwans', 'Nauha khwan',
        'Nauha (noha) lyrics for majlis and matam — elegies mourning Imam Hussain (a.s.) and the martyrs of Karbala, laid out stanza by stanza for easy recitation.'),
    'marsiya': CategoryInfo('Marsiya', 'Marsiyas', 'Marsiya khwans', 'Marsiya khwan',
        'Marsiya lyrics in the tradition of Mir Anis and Mirza Dabeer — long-form elegiac poetry recounting the events of Karbala.'),
    'qasida': CategoryInfo('Qasida', 'Qasidas', 'Qasida khwans', 'Qasida khwan',
        'Qasida and manqabat lyrics in praise of the Prophet (s.a.w.w.) and the Ahlul Bayt (a.s.), ready to read and recite.'),
    'qata': CategoryInfo('Qata', 'Qatas', 'Reciters', 'Reciter',
        'Short qata (qita) verses — compact poems for majlis openings, salaams and personal reflection.'),
  };
}

// ─── Index data ───────────────────────────────────────────────────────────

class IndexKalaam {
  final String id, title, category;
  final String? year;
  final String? poet;
  final List<KalaamPerson> shayars, reciters;
  IndexKalaam(this.id, this.title, this.category, this.year, this.poet, this.shayars, this.reciters);

  factory IndexKalaam.fromJson(Map<String, dynamic> j) => IndexKalaam(
        j['id'] as String,
        j['title'] as String? ?? '',
        j['category'] as String? ?? '',
        j['year'] as String?,
        j['poet'] as String?,
        KalaamPerson.listFrom(j['shayars']),
        KalaamPerson.listFrom(j['reciters']),
      );
}

class PersonSummary {
  final String name, slug;
  int count = 0;
  bool isReciter = false, isShayar = false;
  PersonSummary(this.name, this.slug);
}

String _personSearchKey(String value) =>
    value.toLowerCase().replaceAll(RegExp(r'\s+'), '');

/// Everyone in a category (reciters and shayars together), most kalaams first.
List<PersonSummary> peopleInCategory(List<IndexKalaam> index, String category) {
  final map = <String, PersonSummary>{};
  for (final k in index.where((k) => k.category == category)) {
    final seen = <String>{};
    void add(KalaamPerson p, {required bool reciter}) {
      final key = p.slug.isNotEmpty ? p.slug : p.name.toLowerCase();
      final e = map.putIfAbsent(key, () => PersonSummary(p.name, key));
      if (reciter) {
        e.isReciter = true;
      } else {
        e.isShayar = true;
      }
      if (seen.add(key)) e.count += 1;
    }

    for (final p in k.reciters) {
      add(p, reciter: true);
    }
    for (final p in k.shayars) {
      add(p, reciter: false);
    }
  }
  final list = map.values.toList()
    ..sort((a, b) => b.count != a.count ? b.count - a.count : a.name.compareTo(b.name));
  return list;
}

/// Opens a kalaam from the index: uses a copy already in memory (feed,
/// saved, search) when there is one, otherwise fetches it.
Future<void> openKalaamById(BuildContext context, String id) async {
  final provider = context.read<KalaamProvider>();
  KalaamModel? kalaam;
  for (final list in [provider.feed, provider.savedKalaams, provider.searchResults]) {
    for (final k in list) {
      if (k.id == id && k.content.isNotEmpty) {
        kalaam = k;
        break;
      }
    }
    if (kalaam != null) break;
  }
  final messenger = ScaffoldMessenger.of(context);
  final nav = Navigator.of(context);
  if (kalaam == null) {
    try {
      kalaam = await ApiService.getKalaam(id);
    } catch (_) {
      messenger.showSnackBar(const SnackBar(
        content: Text("Couldn't open this kalaam — check your connection and try again."),
      ));
      return;
    }
  }
  nav.pushNamed('/practice', arguments: <String, dynamic>{
    'kalaam': kalaam,
    'mode': 'follow',
    'startStanza': 0,
  });
}

// ─── Explore tab ──────────────────────────────────────────────────────────

class ExploreScreen extends StatefulWidget {
  const ExploreScreen({super.key});

  @override
  State<ExploreScreen> createState() => _ExploreScreenState();
}

class _ExploreScreenState extends State<ExploreScreen> {
  String _category = kKalaamCategories.first;
  List<IndexKalaam>? _index;
  bool _loading = true;
  String? _error;
  final _search = TextEditingController();
  String _query = '';

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  List<IndexKalaam> _parse(List<dynamic> raw) =>
      raw.whereType<Map<String, dynamic>>().map(IndexKalaam.fromJson).toList();

  Future<void> _load() async {
    final prefs = await SharedPreferences.getInstance();
    // Cached copy first (offline / instant), then refresh.
    final cached = prefs.getString(_kIndexCacheKey);
    if (cached != null && _index == null) {
      try {
        final list = _parse(jsonDecode(cached) as List<dynamic>);
        if (mounted) setState(() => _index = list);
      } catch (_) {}
    }
    try {
      final raw = await ApiService.getKalaamIndex();
      await prefs.setString(_kIndexCacheKey, jsonEncode(raw));
      if (mounted) {
        setState(() {
          _index = _parse(raw);
          _error = null;
        });
      }
    } catch (_) {
      if (mounted && _index == null) {
        setState(() => _error = "Couldn't load categories. Check your connection.");
      }
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  void _select(String c) {
    if (c == _category) return;
    _search.clear();
    setState(() {
      _category = c;
      _query = '';
    });
  }

  @override
  Widget build(BuildContext context) {
    final palette = _Palette.of(context);
    final info = CategoryInfo.all[_category]!;
    final index = _index;
    final count = index?.where((k) => k.category == _category).length ?? 0;
    final people = index == null ? <PersonSummary>[] : peopleInCategory(index, _category);
    final shown = _query.isEmpty
        ? people
        : people
            .where((p) => _personSearchKey(p.name).contains(_personSearchKey(_query)))
            .toList();

    return SafeArea(
      bottom: false,
      child: RefreshIndicator(
        color: palette.accent,
        onRefresh: _load,
        child: CustomScrollView(
          keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag,
          slivers: [
            SliverToBoxAdapter(
              child: Padding(
                padding: const EdgeInsets.fromLTRB(20, 12, 20, 14),
                child: Text(
                  'Explore',
                  style: TextStyle(
                    fontSize: 24,
                    color: palette.textPrimary,
                    fontWeight: FontWeight.w700,
                    letterSpacing: -0.6,
                  ),
                ),
              ),
            ),
            // Horizontal category list with the same tiles as kalaam cards.
            SliverToBoxAdapter(
              child: SizedBox(
                height: 108,
                child: ListView.separated(
                  scrollDirection: Axis.horizontal,
                  padding: const EdgeInsets.symmetric(horizontal: 16),
                  itemCount: kKalaamCategories.length,
                  separatorBuilder: (_, _) => const SizedBox(width: 12),
                  itemBuilder: (ctx, i) {
                    final c = kKalaamCategories[i];
                    final selected = c == _category;
                    return Semantics(
                      button: true,
                      selected: selected,
                      label: CategoryInfo.all[c]!.plural,
                      child: GestureDetector(
                        onTap: () => _select(c),
                        child: Column(
                          children: [
                            AnimatedContainer(
                              duration: const Duration(milliseconds: 200),
                              padding: const EdgeInsets.all(3),
                              decoration: BoxDecoration(
                                borderRadius: BorderRadius.circular(15),
                                border: Border.all(
                                  color: selected ? palette.accent : Colors.transparent,
                                  width: 2,
                                ),
                              ),
                              child: CategoryTile(category: c, size: 64),
                            ),
                            const SizedBox(height: 6),
                            Text(
                              CategoryInfo.all[c]!.plural,
                              style: TextStyle(
                                fontSize: 12,
                                fontWeight: selected ? FontWeight.w700 : FontWeight.w500,
                                color: selected ? palette.accent : palette.textSecondary,
                              ),
                            ),
                          ],
                        ),
                      ),
                    );
                  },
                ),
              ),
            ),
            SliverToBoxAdapter(
              child: Padding(
                padding: const EdgeInsets.fromLTRB(20, 18, 20, 0),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                      decoration: BoxDecoration(
                        color: palette.accent.withValues(alpha: 0.12),
                        borderRadius: BorderRadius.circular(20),
                      ),
                      child: Text(
                        index == null ? info.plural.toUpperCase() : '$count ${info.plural}'.toUpperCase(),
                        style: TextStyle(
                          fontSize: 11,
                          fontWeight: FontWeight.w700,
                          letterSpacing: 0.6,
                          color: palette.accent,
                        ),
                      ),
                    ),
                    const SizedBox(height: 12),
                    Text(
                      '${info.label} Lyrics',
                      style: TextStyle(
                        fontSize: 28,
                        fontWeight: FontWeight.w800,
                        letterSpacing: -0.8,
                        color: palette.textPrimary,
                      ),
                    ),
                    const SizedBox(height: 8),
                    Text(
                      info.intro,
                      style: TextStyle(fontSize: 14, height: 1.5, color: palette.textSecondary),
                    ),
                    const SizedBox(height: 24),
                  ],
                ),
              ),
            ),
            if (index == null && _loading)
              const SliverToBoxAdapter(
                child: Padding(
                  padding: EdgeInsets.all(32),
                  child: Center(child: CircularProgressIndicator()),
                ),
              )
            else if (index == null)
              SliverToBoxAdapter(
                child: Padding(
                  padding: const EdgeInsets.all(24),
                  child: Column(
                    children: [
                      Text(_error ?? '', textAlign: TextAlign.center, style: TextStyle(color: palette.textSecondary)),
                      TextButton(onPressed: _load, child: const Text('Retry')),
                    ],
                  ),
                ),
              )
            else if (people.isEmpty)
              SliverToBoxAdapter(
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(20, 0, 20, 160),
                  child: Text(
                    count == 0
                        ? 'No ${info.plural.toLowerCase()} here yet — check back soon.'
                        : '${info.reciters} and shayars for these ${info.plural.toLowerCase()} are being added — check back soon.',
                    style: TextStyle(color: palette.textSecondary),
                  ),
                ),
              )
            else ...[
              SliverToBoxAdapter(
                child: Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 20),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        '${info.reciters} & Shayars',
                        style: TextStyle(fontSize: 18, fontWeight: FontWeight.w700, color: palette.accent),
                      ),
                      const SizedBox(height: 4),
                      Text(
                        'Choose a ${info.reciter.toLowerCase()} or shayar to see their ${info.plural.toLowerCase()}.',
                        style: TextStyle(fontSize: 13, color: palette.textMuted),
                      ),
                      if (people.length > 6) ...[
                        const SizedBox(height: 14),
                        TextField(
                          controller: _search,
                          onChanged: (v) => setState(() => _query = v.trim().toLowerCase()),
                          textInputAction: TextInputAction.search,
                          decoration: InputDecoration(
                            hintText: 'Search ${people.length} ${info.reciter.toLowerCase()}s and shayars…',
                            prefixIcon: const Icon(Icons.search_rounded),
                            filled: true,
                            fillColor: palette.muted,
                            isDense: true,
                            border: OutlineInputBorder(
                              borderRadius: BorderRadius.circular(14),
                              borderSide: BorderSide.none,
                            ),
                          ),
                        ),
                      ],
                      const SizedBox(height: 8),
                    ],
                  ),
                ),
              ),
              SliverList.separated(
                itemCount: shown.length,
                separatorBuilder: (_, _) => Divider(height: 1, indent: 20, endIndent: 20, color: palette.divider),
                itemBuilder: (ctx, i) => _PersonRow(
                  person: shown[i],
                  info: info,
                  onTap: () => Navigator.of(context).push(MaterialPageRoute(
                    builder: (_) => PersonKalaamsScreen(
                      person: shown[i],
                      category: _category,
                      kalaams: index
                          .where((k) =>
                              k.category == _category &&
                              [...k.reciters, ...k.shayars].any((p) =>
                                  (p.slug.isNotEmpty ? p.slug : p.name.toLowerCase()) == shown[i].slug))
                          .toList()
                        ..sort((a, b) => a.title.compareTo(b.title)),
                    ),
                  )),
                ),
              ),
              if (shown.isEmpty)
                SliverToBoxAdapter(
                  child: Padding(
                    padding: const EdgeInsets.all(20),
                    child: Text('No one matches “${_search.text}”.', style: TextStyle(color: palette.textSecondary)),
                  ),
                ),
              const SliverToBoxAdapter(child: SizedBox(height: 160)),
            ],
          ],
        ),
      ),
    );
  }
}

class _PersonRow extends StatelessWidget {
  final PersonSummary person;
  final CategoryInfo info;
  final VoidCallback onTap;
  const _PersonRow({required this.person, required this.info, required this.onTap});

  @override
  Widget build(BuildContext context) {
    final palette = _Palette.of(context);
    final roles = [if (person.isReciter) info.reciter, if (person.isShayar) 'Shayar'].join(' · ');
    final unit = person.count == 1 ? info.label.toLowerCase() : info.plural.toLowerCase();
    return InkWell(
      onTap: onTap,
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 12),
        child: Row(
          children: [
            CircleAvatar(
              radius: 20,
              backgroundColor: palette.accent.withValues(alpha: 0.12),
              child: Text(
                person.name.trim().isEmpty ? '?' : person.name.trim()[0].toUpperCase(),
                style: TextStyle(fontWeight: FontWeight.w700, color: palette.accent),
              ),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    person.name,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(fontSize: 15, fontWeight: FontWeight.w600, color: palette.textPrimary),
                  ),
                  Text(roles, style: TextStyle(fontSize: 12, color: palette.textMuted)),
                ],
              ),
            ),
            Text('${person.count} $unit', style: TextStyle(fontSize: 13, color: palette.textMuted)),
            const SizedBox(width: 4),
            Icon(Icons.chevron_right_rounded, color: palette.textMuted),
          ],
        ),
      ),
    );
  }
}

// ─── A reciter's / shayar's kalaams in one category ───────────────────────

class PersonKalaamsScreen extends StatelessWidget {
  final PersonSummary person;
  final String category;
  final List<IndexKalaam> kalaams;
  const PersonKalaamsScreen({
    super.key,
    required this.person,
    required this.category,
    required this.kalaams,
  });

  @override
  Widget build(BuildContext context) {
    final palette = _Palette.of(context);
    final info = CategoryInfo.all[category]!;
    final roles = [if (person.isReciter) info.reciter, if (person.isShayar) 'Shayar'].join(' · ');
    final groups = <String, List<IndexKalaam>>{};
    for (final kalaam in kalaams) {
      final year = kalaam.year?.trim().isNotEmpty == true ? kalaam.year!.trim() : 'Undated';
      groups.putIfAbsent(year, () => []).add(kalaam);
    }
    final years = groups.keys.toList()
      ..sort((a, b) {
        if (a == 'Undated') return 1;
        if (b == 'Undated') return -1;
        final yearA = int.tryParse(RegExp(r'\d{3,4}').firstMatch(a)?.group(0) ?? '');
        final yearB = int.tryParse(RegExp(r'\d{3,4}').firstMatch(b)?.group(0) ?? '');
        if (yearA != null && yearB != null && yearA != yearB) return yearB.compareTo(yearA);
        return a.compareTo(b);
      });
    return Scaffold(
      backgroundColor: palette.pageBg,
      appBar: AppBar(
        backgroundColor: palette.pageBg,
        foregroundColor: palette.textPrimary,
        elevation: 0,
        scrolledUnderElevation: 0,
        title: Text(info.plural, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600)),
      ),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(16, 4, 16, 32),
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(4, 0, 4, 16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  person.name,
                  style: TextStyle(
                    fontSize: 26,
                    fontWeight: FontWeight.w800,
                    letterSpacing: -0.6,
                    color: palette.textPrimary,
                  ),
                ),
                const SizedBox(height: 4),
                Text(
                  '$roles · ${kalaams.length} ${kalaams.length == 1 ? info.label.toLowerCase() : info.plural.toLowerCase()}',
                  style: TextStyle(fontSize: 13, color: palette.textSecondary),
                ),
              ],
            ),
          ),
          for (final year in years)
            Card(
              color: palette.cardBg,
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(16),
                side: BorderSide(color: palette.divider),
              ),
              clipBehavior: Clip.antiAlias,
              child: ExpansionTile(
                title: Text(year, style: TextStyle(fontWeight: FontWeight.w700, color: palette.textPrimary)),
                subtitle: Text(
                  '${groups[year]!.length} ${groups[year]!.length == 1 ? info.label.toLowerCase() : info.plural.toLowerCase()}',
                  style: TextStyle(color: palette.textSecondary),
                ),
                childrenPadding: const EdgeInsets.fromLTRB(10, 0, 10, 10),
                children: [
                  for (final k in groups[year]!) _IndexKalaamCard(kalaam: k, exclude: person.slug),
                ],
              ),
            ),
        ],
      ),
    );
  }
}

class _IndexKalaamCard extends StatelessWidget {
  final IndexKalaam kalaam;
  final String exclude;
  const _IndexKalaamCard({required this.kalaam, required this.exclude});

  @override
  Widget build(BuildContext context) {
    final palette = _Palette.of(context);
    String key(KalaamPerson p) => p.slug.isNotEmpty ? p.slug : p.name.toLowerCase();
    final others = [
      if (kalaam.reciters.any((p) => key(p) != exclude))
        joinPersonNames(kalaam.reciters.where((p) => key(p) != exclude).toList()),
      if (kalaam.shayars.any((p) => key(p) != exclude))
        'Shayar: ${joinPersonNames(kalaam.shayars.where((p) => key(p) != exclude).toList())}'
      else if (kalaam.shayars.isEmpty && (kalaam.poet ?? '').isNotEmpty)
        'Shayar: ${kalaam.poet}',
    ].join(' · ');
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: Material(
        color: palette.cardBg,
        borderRadius: BorderRadius.circular(18),
        child: InkWell(
          borderRadius: BorderRadius.circular(18),
          onTap: () => openKalaamById(context, kalaam.id),
          child: Container(
            padding: const EdgeInsets.all(10),
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(18),
              border: Border.all(color: palette.divider),
            ),
            child: Row(
              children: [
                CategoryTile(category: kalaam.category, size: 56),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        kalaam.title,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(fontSize: 15, fontWeight: FontWeight.w700, color: palette.textPrimary),
                      ),
                      if (others.isNotEmpty) ...[
                        const SizedBox(height: 2),
                        Text(
                          others,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(fontSize: 12, color: palette.textSecondary),
                        ),
                      ],
                    ],
                  ),
                ),
                Icon(Icons.chevron_right_rounded, color: palette.textMuted),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
