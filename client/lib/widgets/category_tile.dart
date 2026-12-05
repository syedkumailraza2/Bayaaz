import 'package:flutter/material.dart';

/// The category "image" used on kalaam cards: the category's Urdu name in
/// white on a coloured rounded square (same glyphs/colours as the feed cards
/// and the website).
class CategoryTile extends StatelessWidget {
  final String category;
  final double size;
  const CategoryTile({super.key, required this.category, this.size = 67});

  static const _tiles = <String, (String, Color)>{
    'nauha': ('نوحہ', Color(0xFFFDA944)),
    'marsiya': ('مرثیہ', Color(0xFFB45D2C)),
    'qasida': ('قصیدہ', Color(0xFF2E7B7E)),
    'qata': ('قطع', Color(0xFF234547)),
  };

  @override
  Widget build(BuildContext context) {
    final (glyph, color) = _tiles[category] ?? ('بیاض', const Color(0xFF234547));
    return Container(
      width: size,
      height: size,
      decoration: BoxDecoration(
        color: color,
        borderRadius: BorderRadius.circular(size * 0.165),
      ),
      alignment: Alignment.center,
      child: Text(
        glyph,
        textDirection: TextDirection.rtl,
        style: TextStyle(
          fontSize: size * 0.3,
          height: 1.0,
          color: Colors.white,
          fontWeight: FontWeight.w500,
          letterSpacing: -0.8,
        ),
      ),
    );
  }
}
