const db = require("../config/db");
const { VHC_COLUMNS, withVhc } = require("../utils/vhc");

const getFavorites = async (req, res) => {
  try {
    const buyerId = req.user.id;

    const [favorites] = await db.query(
      `SELECT 
        f.id AS favorite_id,
        f.created_at AS saved_at,
        l.id,
        l.livestock_type,
        l.category,
        l.unit,
        l.breed,
        l.age,
        l.weight,
        l.price,
        l.quantity,
        l.health_status,
        l.location,
        l.description,
        l.image_url,
        l.documents,
        ${VHC_COLUMNS.map((column) => `l.${column}`).join(", ")},
        l.status,
        l.reviewed_at,
        l.auto_approved_at,
        l.created_at,
        u.id AS seller_id,
        u.full_name AS seller_name,
        u.is_verified AS seller_verified,
        u.profile_image AS seller_avatar
      FROM favorites f
      JOIN livestock_listings l ON f.listing_id = l.id
      JOIN users u ON l.farmer_id = u.id
      WHERE f.buyer_id = ?
      ORDER BY f.created_at DESC`,
      [buyerId]
    );

    const totalValue = favorites.reduce(
      (sum, item) => sum + Number(item.price || 0),
      0
    );

    res.json({
      favorites: favorites.map((favorite) => withVhc(favorite)),
      stats: {
        savedListings: favorites.length,
        verifiedSellers: favorites.filter((item) => item.seller_verified).length,
        savedValue: totalValue,
        activeInquiries: 0,
      },
    });
  } catch (error) {
    console.error("Favorites error:", error);
    res.status(500).json({ message: "Server error loading favorites" });
  }
};

const addFavorite = async (req, res) => {
  try {
    const buyerId = req.user.id;
    const { listingId } = req.body;

    if (!listingId) {
      return res.status(400).json({ message: "Listing ID is required" });
    }

    await db.query(
      "INSERT IGNORE INTO favorites (buyer_id, listing_id) VALUES (?, ?)",
      [buyerId, listingId]
    );

    res.status(201).json({ message: "Listing saved successfully" });
  } catch (error) {
    console.error("Add favorite error:", error);
    res.status(500).json({ message: "Server error saving favorite" });
  }
};

const removeFavorite = async (req, res) => {
  try {
    const buyerId = req.user.id;
    const { listingId } = req.params;

    await db.query(
      "DELETE FROM favorites WHERE buyer_id = ? AND listing_id = ?",
      [buyerId, listingId]
    );

    res.json({ message: "Favorite removed successfully" });
  } catch (error) {
    console.error("Remove favorite error:", error);
    res.status(500).json({ message: "Server error removing favorite" });
  }
};

module.exports = { getFavorites, addFavorite, removeFavorite };